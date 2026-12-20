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
import { GenerateRandomString, requirejs } from 'partic2/jsutils1/base';
import { path } from 'partic2/jsutils1/webutils';
import { getPersistentRegistered, importRemoteModule, ServerHostWorker1Rpc, ServerHostWorker1RpcName } from 'partic2/pxprpcClient/registry';
import { buildTjs } from 'partic2/tjshelper/tjsbuilder';
import { vscodeExtensionRpc } from 'partic2/pxseedbridge4vscode/utils';

const __name__ = requirejs.getLocalRequireModule(require);

type VscodeApi = typeof import('partic2/pxseedbridge4vscode/vscodeapi');
type WorkerSide = typeof import('partic2/pxseedbridge4vscode/workerSide');

let vscodeapiFuture = new Singleton(async () => {
    return await importRemoteModule(vscodeExtensionRpc, 'partic2/pxseedbridge4vscode/vscodeapi') as VscodeApi;
});

let workerSideFuture = new Singleton(async () => {
    return await importRemoteModule(ServerHostWorker1Rpc, 'partic2/pxseedbridge4vscode/workerSide') as WorkerSide;
});

let codeContext: RemoteRunCodeContext | null = null;
let inspector: RemoteCodeContextInspector | null = null;
let eventLoopStarted = false;
let running = false;
let consoleOutputLines: string[] = [];
let cachedSourceRoot: string | null = null;

function onConsoleData(ev: CodeContextEvent<ConsoleDataEventData>) {
    if (!running) return;
    let level = ev.data?.level ?? 'log';
    let message = ev.data?.message ?? '';
    consoleOutputLines.push(`[${level}] ${message}`);
}

function truncateText(text: string, maxLength: number) {
    if (text.length <= maxLength) return text;
    return text.substring(0, maxLength) + '...';
}

function limitLines(text: string, maxLines: number) {
    let lines = text.split(/\r?\n/);
    if (lines.length <= maxLines) return text;
    return [...lines.slice(0, maxLines), `... (${lines.length - maxLines} more lines)`].join('\n');
}

function formatInlineValue(value: any, depth = 0, seen = new Set<any>()): string {
    if (value === undefined) return 'undefined';
    if (value === null) return 'null';
    if (typeof value === 'string') return JSON.stringify(value);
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
    if (depth >= 3) return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    try {
        if (Array.isArray(value)) {
            let items = value.map((v) => formatInlineValue(v, depth + 1, seen));
            return `[${items.join(', ')}]`;
        }
        let ctorName = value[magicPropertyName.objectConstructorName];
        let keys = Object.keys(value).filter((k) => !k.startsWith(magicPropertyName.serializingEscapeMark));
        let body = keys.map((k) => `${k}: ${formatInlineValue(value[k], depth + 1, seen)}`).join(', ');
        if (typeof ctorName === 'string' && ctorName !== '' && ctorName !== 'Object') {
            return `${ctorName} { ${body} }`;
        }
        return `{ ${body} }`;
    } finally {
        seen.delete(value);
    }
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
    if (running) return;
    const ctx = codeContext;
    const insp = inspector;
    if (ctx == null || insp == null) {
        console.warn('[pxseed inline run] not connected to ServerHostWorker1.');
        return;
    }
    running = true;
    consoleOutputLines = [];
    try {
        let vscodeapi = await vscodeapiFuture.get();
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
                let text = truncateText(limitLines(`Import error: ${importResult.err}`, 12), 2000);
                await vscodeapi.setInlineDecoration({
                    fileName, startLine: blockStartLine, startCharacter: blockStartChar,
                    endLine: blockEndLine, text, kind: 'error'
                });
                return;
            }
        }

        let concatCode = selectedCode.join('\n');
        if (concatCode.trim() === '') return;

        let workerSide = await workerSideFuture.get();
        let compiledCode = await workerSide.transpileTypescript(concatCode, fileName);
        compiledCode = stripExportModifiers(compiledCode);

        await vscodeapi.setInlineDecoration({
            fileName, startLine: blockStartLine, startCharacter: blockStartChar,
            endLine: blockEndLine, text: 'Running...', kind: 'running'
        });

        let resultVariable = '__result_' + GenerateRandomString();
        let runResult = await ctx.runCode(compiledCode, resultVariable);
        //Give console.data events from the remote context a moment to arrive.
        await new Promise((resolve) => setTimeout(resolve, 50));

        let outputLines = [...consoleOutputLines];
        let kind: 'output' | 'error' = 'output';
        if (runResult.err != null) {
            kind = 'error';
            let errorDetail = runResult.err;
            try {
                let errVal = await inspectCodeContextVariable(insp, [resultVariable], { maxDepth: 1 });
                if (errVal && typeof errVal === 'object' && typeof errVal.stack === 'string' && errVal.stack !== '') {
                    errorDetail = errVal.stack;
                }
            } catch (e) { }
            outputLines.push(limitLines(errorDetail, 12));
        } else if (runResult.stringResult != null) {
            outputLines.push(`=> ${JSON.stringify(runResult.stringResult)}`);
        } else {
            let resultValue: any;
            try {
                resultValue = await inspectCodeContextVariable(insp, [resultVariable], { maxDepth: 1 });
            } catch (e: any) {
                resultValue = `[inspect failed: ${e.toString()}]`;
            }
            if (resultValue !== undefined || outputLines.length === 0) {
                outputLines.push(`=> ${formatInlineValue(resultValue)}`);
            }
        }

        let text = truncateText(outputLines.join('\n'), 2000);
        await vscodeapi.setInlineDecoration({
            fileName, startLine: blockStartLine, startCharacter: blockStartChar,
            endLine: blockEndLine, text, kind
        });
    } finally {
        running = false;
    }
}

async function vscodeEventLoop(vscodeapi: VscodeApi) {
    while (true) {
        let ev = await vscodeapi.waitEvent('keyboardShortcut');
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

export async function enableInlineRun() {
    let vscodeapi = await vscodeapiFuture.get();
    try {
        await vscodeapi.registerKeyboardShortcut('ctrl+enter');
        if (codeContext == null || inspector == null) {
            let rpc = await getPersistentRegistered(ServerHostWorker1RpcName);
            if (rpc == null) {
                throw new Error(`RPC client "${ServerHostWorker1RpcName}" not found.`);
            }
            codeContext = new RemoteRunCodeContext(await rpc.ensureConnected());
            await codeContext.inited.get();
            inspector = await ensureJavascriptInspectorForCodeContextInstalled(codeContext);
            codeContext.event.addEventListener('console.data', onConsoleData as any);
        }
        if (!eventLoopStarted) {
            eventLoopStarted = true;
            vscodeEventLoop(vscodeapi).catch((err) => {
                eventLoopStarted = false;
                console.error('[pxseed inline run] event loop stopped:', err);
            });
        }
        try {
            await vscodeapi.showInformationMessage('pxseed inline run enabled. Press Ctrl+Enter in an editor.');
        } catch (e) { }
    } catch (err: any) {
        try {
            await vscodeapi.showErrorMessage('pxseed inline run enable failed: ' + (err?.message ?? String(err)));
        } catch (e) { }
        throw err;
    }
}

export async function disableInlineRun() {
    try {
        let vscodeapi = await vscodeapiFuture.get();
        await vscodeapi.clearInlineDecorations();
    } catch (e) { }
}
