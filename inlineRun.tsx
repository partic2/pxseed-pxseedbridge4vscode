//Enable inline TS code execution on Ctrl+Enter.
//Code runs in ServerHostWorker1 and result/output is shown as VS Code text decorations.

import { CodeContextEvent } from 'partic2/CodeRunner/CodeContext';
import {
    ConsoleDataEventData,
    ensureJavascriptInspectorForCodeContextInstalled,
    inspectCodeContextVariable,
    magicPropertyName,
    MiscObject,
    RemoteCodeContextInspector,
    UnidentifiedObject
} from 'partic2/CodeRunner/Inspector';
import { RemoteRunCodeContext } from 'partic2/CodeRunner/RemoteCodeContext';
import { Singleton } from 'partic2/CodeRunner/jsutils2';
import { GenerateRandomString } from 'partic2/jsutils1/base';
import { BuildUrlFromJsEntryModule, GetUrlQueryVariable2, path } from 'partic2/jsutils1/webutils';
import { getPersistentRegistered, importRemoteModule, ServerHostRpcName, ServerHostWorker1Rpc, ServerHostWorker1RpcName } from 'partic2/pxprpcClient/registry';
import { buildTjs } from 'partic2/tjshelper/tjsbuilder';
import { getVscodeApi, resetVscodeConnection, VscodeApi, VscodeConnectionInitContext } from 'partic2/pxseedbridge4vscode/utils';

const SHARED_CONTEXT_ID = 'partic2/pxseedbridge4vscode/inlineRun';

type WorkerSide = typeof import('partic2/pxseedbridge4vscode/workerSide');

let workerSideFuture = new Singleton(async () => {
    return await importRemoteModule(ServerHostWorker1Rpc, 'partic2/pxseedbridge4vscode/workerSide') as WorkerSide;
});

let codeContext: RemoteRunCodeContext | null = null;
let inspector: RemoteCodeContextInspector | null = null;
let eventLoopStarted = false;
let eventLoopToken = 0;
let inlineRunEnabled = false;
let inlineRunReady = false;
let cachedSourceRoot: string | null = null;
let currentVscodeapi: VscodeApi | null = null;

interface ActiveInlineRun {
    runId: string,
    fileName: string,
    entryId: string,
    startLine: number,
    startCharacter: number,
    endLine: number,
    vscodeapi: VscodeApi,
    finished: boolean
}

let activeRuns = new Map<string, ActiveInlineRun>();
let latestRunId: string | null = null;
let lastRunVscodeapi: VscodeApi | null = null;
let pendingConsoleLines: string[] = [];
let sharedConsoleUpdateTimer: any = null;

function stopActiveRun(st: ActiveInlineRun) {
    st.finished = true;
    if (activeRuns.get(st.runId) === st) {
        activeRuns.delete(st.runId);
    }
}

async function pushSharedConsoleOutput() {
    if (pendingConsoleLines.length === 0) return;
    let api = lastRunVscodeapi ?? currentVscodeapi;
    if (api == null) return;
    let text = pendingConsoleLines.splice(0).join('\n');
    try {
        await api.appendSharedConsoleOutput(text);
    } catch (err) {
        pendingConsoleLines.unshift(text);
        throw err;
    }
}

function scheduleSharedConsoleUpdate() {
    if (sharedConsoleUpdateTimer != null) return;
    sharedConsoleUpdateTimer = setTimeout(() => {
        sharedConsoleUpdateTimer = null;
        pushSharedConsoleOutput().catch((err) => {
            console.warn('[pxseed inline run] shared console update failed:', err);
        });
    }, 100);
}

function onConsoleData(ev: CodeContextEvent<ConsoleDataEventData>) {
    if (!inlineRunEnabled) return;
    let level = ev.data?.level ?? 'log';
    let message = ev.data?.message ?? '';
    pendingConsoleLines.push(`[${level}] ${message}`);
    scheduleSharedConsoleUpdate();
}

function limitResultTextLength(text: string, maxLength: number) {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + `\n... (${text.length - maxLength} more characters)`;
}

function formatDisplayString(value: string) {
    if (value.includes('\n') || value.includes('\r')) {
        return '`' + value.replace(/`/g, '\\`') + '`';
    }
    return JSON.stringify(value);
}

function isShortCommentResult(value: any, formatted: string) {
    if (formatted.includes('\n') || formatted.includes('\r')) return false;
    if (typeof value === 'string') {
        return value.length <= 120 && !/[\r\n]/.test(value);
    }
    return typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean'
        || value === null || value === undefined;
}

function formatInlineValue(value: any, depth = 0, seen = new Set<any>(), maxDepth = 3, maxKeys = 20): string {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (typeof value === 'string') return formatDisplayString(value);
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    if (typeof value === 'function') return `[Function ${value.name || 'anonymous'}]`;
    if (typeof value === 'symbol') return value.toString();
    if (value instanceof UnidentifiedObject) {
        let ctor = value[magicPropertyName.objectConstructorName] ?? 'Object';
        if (ctor === 'Array') return `[Array(${value.keyCount})]`;
        return `[${ctor}(${value.keyCount})]`;
    }
    if (value instanceof MiscObject) {
        if (value.type === 'function') return `[Function ${value.functionName ?? 'anonymous'}]`;
        if (value.type === 'serializingError') return `[SerializingError: ${value.errorMessage ?? ''}]`;
        return '[Object]';
    }
    if (value instanceof Date) return value.toISOString();
    if (value instanceof ArrayBuffer) return `[ArrayBuffer(${value.byteLength})]`;
    if (ArrayBuffer.isView(value)) return `[${value.constructor?.name ?? 'TypedArray'}(${value.byteLength})]`;
    if (typeof value.message === 'string' && typeof value.stack === 'string') {
        let name = typeof value[magicPropertyName.objectConstructorName] === 'string'
            ? value[magicPropertyName.objectConstructorName] : 'Error';
        return `${name}: ${value.message}`;
    }
    if (depth >= maxDepth) {
        if (Array.isArray(value)) return `[Array(${value.length})]`;
        let ctor = typeof value[magicPropertyName.objectConstructorName] === 'string'
            && value[magicPropertyName.objectConstructorName] !== '' ? value[magicPropertyName.objectConstructorName] : 'Object';
        return `[${ctor}]`;
    }
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    try {
        if (Array.isArray(value)) {
            let items = value.slice(0, maxKeys).map((v) => formatInlineValue(v, depth + 1, seen, maxDepth, maxKeys));
            if (value.length > maxKeys) items.push(`... ${value.length - maxKeys} more`);
            return `[${items.join(', ')}]`;
        }
        let ctorName = value[magicPropertyName.objectConstructorName];
        let keys = Object.keys(value).filter((k) => !k.startsWith(magicPropertyName.serializingEscapeMark));
        let shownKeys = keys.slice(0, maxKeys);
        let body = shownKeys.map((k) => `${k}: ${formatInlineValue(value[k], depth + 1, seen, maxDepth, maxKeys)}`).join(', ');
        if (keys.length > maxKeys) body += (body ? ', ' : '') + `... ${keys.length - maxKeys} more`;
        if (typeof ctorName === 'string' && ctorName !== '' && ctorName !== 'Object') {
            return `${ctorName} { ${body} }`;
        }
        return `{ ${body} }`;
    } finally {
        seen.delete(value);
    }
}

function isComplexInlineValue(value: any, depth = 0): boolean {
    if (value === null || value === undefined) return false;
    if (typeof value !== 'object') return false;
    if (value instanceof Date) return false;
    if (value instanceof MiscObject) return false;
    if (value instanceof UnidentifiedObject) return true;
    if (value instanceof ArrayBuffer || ArrayBuffer.isView(value)) return true;
    if (depth >= 2) return true;
    if (Array.isArray(value)) {
        if (value.length > 10) return true;
        return value.some((v) => isComplexInlineValue(v, depth + 1));
    }
    let keys = Object.keys(value).filter((k) => !k.startsWith(magicPropertyName.serializingEscapeMark));
    if (keys.length > 10) return true;
    return keys.some((k) => isComplexInlineValue(value[k], depth + 1));
}

async function buildObjectViewerUrl(contextId: string, variableName: string) {
    let key: string | null = null;
    let clientInfo = await getPersistentRegistered(ServerHostRpcName);
    if (clientInfo != null) {
        key = GetUrlQueryVariable2(clientInfo.url, 'key');
    }
    let args = `__ctxId=${encodeURIComponent(contextId)}&__var=${encodeURIComponent(variableName)}`;
    if (key != null) {
        args += '&__pxprpcKey=' + encodeURIComponent(key);
    }
    let url = BuildUrlFromJsEntryModule('partic2/pxseedbridge4vscode/objectViewer', args);
    return new URL(url, globalThis.window.location.toString()).toString();
}

function stripExportModifiers(code: string) {
    return code
        .replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '')
        .replace(/^\s*export\s+default\s+/gm, '')
        .replace(/^\s*export\s+(?=(async\s+)?(function|class|const|let|var)\b)/gm, '');
}

async function getSourceRoot() {
    if (cachedSourceRoot == null) {
        cachedSourceRoot = (await (await workerSideFuture.get()).getServerPxseedRootPath()) + '/source';
    }
    return cachedSourceRoot;
}

async function getModuleName(filename: string) {
    let sourceRoot = await getSourceRoot();
    return filename.replace(/\.tsx?$/, '').substring(sourceRoot.length + 1).replace(/\\/g, '/');
}

async function handleRunRequest() {
    const ctx = codeContext;
    const insp = inspector;
    if (ctx == null || insp == null) {
        console.warn('[pxseed inline run] not connected to ServerHostWorker1.');
        return;
    }
    let activeRun: ActiveInlineRun | null = null;
    try {
        let vscodeapi = currentVscodeapi ?? await getVscodeApi();
        await vscodeapi.saveAll();
        let editingFile = await vscodeapi.getEditingFile();
        if (editingFile == null) return;
        let fileName: string = editingFile.fileName;
        let fullText: string;
        if (typeof editingFile.text === 'string') {
            fullText = editingFile.text;
        } else {
            let tjs = await buildTjs();
            fullText = new TextDecoder().decode(await tjs.readFile(fileName));
        }
        let lines = fullText.split(/\r?\n/);
        let { start, end } = editingFile.select;
        let startLine = Math.max(0, Math.min(start.line, lines.length - 1));
        let endLine = Math.max(0, Math.min(end.line, lines.length - 1));
        let startChar = Math.max(0, Math.min(start.character, lines[startLine].length));
        let endChar = Math.max(0, Math.min(end.character, lines[endLine].length));

        let selectedCode: string[] = [];
        let blockStartLine = startLine;
        let blockStartChar = startChar;
        let blockEndLine = endLine;

        if (startLine === endLine && startChar === endChar) {
            //Expand to the surrounding block delimited by blank lines.
            blockStartLine = startLine;
            for (let t = startLine; t >= 0; t--) {
                if (/^\s*$/.test(lines[t])) {
                    blockStartLine = t + 1;
                    break;
                }
                if (t === 0) blockStartLine = 0;
            }
            blockEndLine = endLine;
            for (let t = endLine; t < lines.length; t++) {
                if (/^\s*$/.test(lines[t])) {
                    blockEndLine = t - 1;
                    break;
                }
                if (t === lines.length - 1) blockEndLine = lines.length - 1;
            }
            if (blockEndLine < blockStartLine) return;
            blockStartChar = 0;
            for (let t = blockStartLine; t <= blockEndLine; t++) {
                selectedCode.push(lines[t]);
            }
        } else if (startLine === endLine) {
            selectedCode.push(lines[startLine].substring(startChar, endChar));
        } else {
            selectedCode.push(lines[startLine].substring(startChar));
            for (let t = startLine + 1; t < endLine; t++) {
                selectedCode.push(lines[t]);
            }
            selectedCode.push(lines[endLine].substring(0, endChar));
        }

        let entryId = `${blockStartLine}:${blockStartChar}:${blockEndLine}`;
        let runId = GenerateRandomString();
        let curRun: ActiveInlineRun = {
            runId, fileName, entryId,
            startLine: blockStartLine, startCharacter: blockStartChar, endLine: blockEndLine,
            vscodeapi, finished: false
        };
        activeRun = curRun;
        for (let t1 of Array.from(activeRuns.values())) {
            if (t1.fileName === fileName && t1.entryId === entryId) {
                stopActiveRun(t1);
            }
        }
        activeRuns.set(runId, curRun);
        latestRunId = runId;
        lastRunVscodeapi = vscodeapi;

        //Collect and rewrite non-type imports in the whole file.
        let importDecl: string[] = [];
        let modName: string | null = null;
        for (let line of lines) {
            if (line.match(/^import[ \{\*]/) != null && line.match(/^import\s+type/) == null) {
                let relMod = line.match(/['"](\..+)['"][\s;]+$/);
                if (relMod != null) {
                    if (modName == null) modName = await getModuleName(fileName);
                    let resolved = path.join(modName, '..', relMod[1]);
                    line = line.substring(0, relMod.index) + line.substring(relMod.index!).replace(relMod[1], resolved);
                }
                importDecl.push(line);
            }
        }

        if (importDecl.length > 0) {
            let importResult = await ctx.runCode(importDecl.join('\n'), '');
            if (importResult.err != null) {
                let text = limitResultTextLength(`Import error: ${importResult.err}`, 100000);
                await vscodeapi.setInlineDecoration({
                    fileName, entryId, startLine: blockStartLine, startCharacter: blockStartChar,
                    endLine: blockEndLine, text, kind: 'error',
                    latest: latestRunId === curRun.runId
                });
                return;
            }
        }

        let concatCode = selectedCode.join('\n');
        if (concatCode.trim() === '') return;

        let workerSide = await workerSideFuture.get();
        let compiledCode = await workerSide.transpileTypescript(concatCode, fileName);
        compiledCode = stripExportModifiers(compiledCode);
        if (curRun.finished) return;
        await vscodeapi.setInlineDecoration({
            fileName, entryId, startLine: blockStartLine, startCharacter: blockStartChar,
            endLine: blockEndLine, text: 'Running...', kind: 'running',
            latest: latestRunId === curRun.runId
        });

        let resultVariable = '__result_' + GenerateRandomString();
        let runResult = await ctx.runCode(compiledCode, resultVariable);
        //Give console.data events from the remote context a moment to arrive.
        await new Promise((resolve) => setTimeout(resolve, 50));
        if (curRun.finished) return;

        let outputLines: string[] = [];
        let kind: 'output' | 'error' = 'output';
        let viewObject: { viewerUrl: string } | undefined = undefined;
        let asComment = false;
        if (runResult.err != null) {
            kind = 'error';
            let errorDetail = runResult.err;
            try {
                let errVal = await inspectCodeContextVariable(insp, [resultVariable], { maxDepth: 1 });
                if (errVal && typeof errVal === 'object' && typeof errVal.stack === 'string' && errVal.stack !== '') {
                    errorDetail = errVal.stack;
                }
            } catch (e) { }
            outputLines.push(errorDetail);
        } else if (runResult.stringResult != null) {
            let formattedResult = formatDisplayString(String(runResult.stringResult));
            outputLines.push(`=> ${formattedResult}`);
            asComment = isShortCommentResult(String(runResult.stringResult), formattedResult);
        } else {
            let resultValue: any;
            try {
                resultValue = await inspectCodeContextVariable(insp, [resultVariable], { maxDepth: 2, maxKeyCount: 100 });
            } catch (e: any) {
                resultValue = `[inspect failed: ${e.toString()}]`;
            }
            if (resultValue !== undefined || outputLines.length === 0) {
                if (isComplexInlineValue(resultValue)) {
                    let summary = formatInlineValue(resultValue, 0, new Set<any>(), 2, 4);
                    try {
                        viewObject = { viewerUrl: await buildObjectViewerUrl(SHARED_CONTEXT_ID, resultVariable) };
                    } catch (e) {
                        console.warn('[pxseed inline run] failed to build object viewer url:', e);
                    }
                    outputLines.push(`=> ${summary}`);
                } else {
                    let formattedResult = formatInlineValue(resultValue);
                    outputLines.push(`=> ${formattedResult}`);
                    asComment = isShortCommentResult(resultValue, formattedResult);
                }
            }
        }

        let text = limitResultTextLength(outputLines.join('\n'), 100000);
        if (curRun.finished) return;
        await vscodeapi.setInlineDecoration({
            fileName, entryId, startLine: blockStartLine, startCharacter: blockStartChar,
            endLine: blockEndLine, text, kind, viewObject, asComment,
            latest: latestRunId === curRun.runId
        });
    } finally {
        if (activeRun != null) {
            stopActiveRun(activeRun);
        }
    }
}

async function vscodeEventLoop(vscodeapi: VscodeApi, token: number) {
    while (inlineRunEnabled && token === eventLoopToken) {
        let ev = await vscodeapi.waitEvent('keyboardShortcut');
        if (!inlineRunEnabled || token !== eventLoopToken) return;
        if (ev == null) continue;
        let { type, data } = ev;
        if (type === 'keyboardShortcut') {
            if (data?.args?.key === 'ctrl+enter') {
                handleRunRequest().catch((err) => {
                    console.error('[pxseed inline run] run failed:', err);
                });
            }
        }
    }
}

export async function initInlineRun(ctx: VscodeConnectionInitContext) {
    let vscodeapi = ctx.vscodeapi;
    if (!ctx.reconnect && inlineRunReady && eventLoopStarted && currentVscodeapi === vscodeapi
        && codeContext != null && inspector != null) {
        return;
    }
    inlineRunEnabled = true;
    inlineRunReady = false;
    eventLoopToken++;
    eventLoopStarted = false;
    currentVscodeapi = vscodeapi;
    try {
        await vscodeapi.registerKeyboardShortcut('ctrl+enter');
        if (codeContext == null || inspector == null) {
            let rpc = await getPersistentRegistered(ServerHostWorker1RpcName);
            if (rpc == null) {
                throw new Error(`RPC client "${ServerHostWorker1RpcName}" not found.`);
            }
            let client1 = await rpc.ensureConnected();
            let workerSide = await importRemoteModule(client1, 'partic2/pxseedbridge4vscode/workerSide') as WorkerSide;
            let connector = await workerSide.getOrCreateSharedRunCodeContext(SHARED_CONTEXT_ID);
            codeContext = new RemoteRunCodeContext(client1, connector);
            await codeContext.inited.get();
            inspector = await ensureJavascriptInspectorForCodeContextInstalled(codeContext);
            codeContext.event.addEventListener('console.data', onConsoleData as any);
        }
        eventLoopStarted = true;
        let token = ++eventLoopToken;
        vscodeEventLoop(vscodeapi, token).catch((err) => {
            if (token === eventLoopToken) {
                eventLoopStarted = false;
                inlineRunReady = false;
                currentVscodeapi = null;
                resetVscodeConnection();
            }
            console.error('[pxseed inline run] event loop stopped:', err);
        });
        inlineRunReady = true;
        try {
            await vscodeapi.showInformationMessage('pxseed inline run enabled. Press Ctrl+Enter in an editor.');
        } catch (e) { }
    } catch (err: any) {
        eventLoopStarted = false;
        inlineRunReady = false;
        try {
            await vscodeapi.showErrorMessage('pxseed inline run enable failed: ' + (err?.message ?? String(err)));
        } catch (e) { }
        throw err;
    }
}

export function disableInlineRun() {
    inlineRunEnabled = false;
    inlineRunReady = false;
    eventLoopToken++;
    eventLoopStarted = false;
    latestRunId = null;
    lastRunVscodeapi = null;
    pendingConsoleLines = [];
    if (sharedConsoleUpdateTimer != null) {
        clearTimeout(sharedConsoleUpdateTimer);
        sharedConsoleUpdateTimer = null;
    }
    for (let st of Array.from(activeRuns.values())) {
        stopActiveRun(st);
    }
    return (async () => {
        try {
            let vscodeapi = currentVscodeapi ?? await getVscodeApi();
            await vscodeapi.clearInlineDecorations();
        } catch (e) { }
        currentVscodeapi = null;
        resetVscodeConnection();
    })();
}
