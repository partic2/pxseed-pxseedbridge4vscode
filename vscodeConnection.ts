//VS Code extension service connection manager:
//launch VS Code by command, probe plugin TCP service every 1s with 15s timeout,
//then run vscodeConnectionInits once for the established connection.

import { getPersistentRegistered, importRemoteModule, ServerHostRpcName } from 'partic2/pxprpcClient/registry';
import { getVscodeApi, resetVscodeConnection, vscodeapiFuture, vscodeExtensionRpc } from './utils';
import { vscodeConnectionInits } from './vscodeInits';
import { disableInlineRun } from './inlineRun';

let launchGeneration = 0;
let initChain: Promise<void> = Promise.resolve();
let lastInitializedApi: any = null;

function waitWithTimeout<T>(p: Promise<T>, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
        let timer = setTimeout(() => reject(new Error('connect timeout')), timeoutMs);
        p.then((v) => {
            clearTimeout(timer);
            resolve(v);
        }, (err) => {
            clearTimeout(timer);
            reject(err);
        });
    });
}

function sleep(ms: number) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function probeVscodeServiceOnce(timeoutMs: number): Promise<boolean> {
    vscodeExtensionRpc.reset();
    try {
        await waitWithTimeout(vscodeExtensionRpc.get(), timeoutMs);
        return true;
    } catch (err) {
        vscodeExtensionRpc.reset();
        return false;
    }
}

function connectAndInitOnce(reconnect: boolean): Promise<void> {
    let next = initChain.catch(() => { }).then(async () => {
        let vscodeapi = await getVscodeApi();
        if (!reconnect && lastInitializedApi === vscodeapi) {
            return;
        }
        let inits = vscodeConnectionInits.slice();
        for (let init of inits) {
            await init({ vscodeapi, reconnect });
        }
        lastInitializedApi = vscodeapi;
    });
    initChain = next.catch(() => { });
    return next;
}

export interface LaunchVscodeInitOptions {
    command: string,
    timeoutMs?: number,
    onProgress?: (elapsedMs: number, attempt: number) => void
}

export async function launchVscodeAndInit(opt: LaunchVscodeInitOptions) {
    let command = (typeof opt?.command === 'string' ? opt.command : '').trim();
    if (command === '') {
        throw new Error('VS Code launch command is empty.');
    }
    let gen = ++launchGeneration;
    lastInitializedApi = null;
    resetVscodeConnection();
    let rpc = await getPersistentRegistered(ServerHostRpcName);
    if (rpc == null) {
        throw new Error(`RPC client "${ServerHostRpcName}" not found.`);
    }
    let client = await rpc.ensureConnected();
    let launcher = await importRemoteModule(client, 'partic2/pxseedbridge4vscode/vscodeLauncher');
    await launcher.launchVscodeCommand(command);
    let timeoutMs = (typeof opt.timeoutMs === 'number' && opt.timeoutMs > 0) ? opt.timeoutMs : 30000;
    let start = Date.now();
    let deadline = start + timeoutMs;
    let attempt = 0;
    while (true) {
        if (gen !== launchGeneration) return;
        attempt++;
        let remain = Math.max(200, deadline - Date.now());
        let connected = await probeVscodeServiceOnce(Math.min(1000, remain));
        if (gen !== launchGeneration) return;
        if (connected) {
            try {
                await connectAndInitOnce(true);
                return;
            } catch (err) {
                lastInitializedApi = null;
                resetVscodeConnection();
                throw err;
            }
        }
        if (Date.now() >= deadline) break;
        try {
            opt.onProgress?.(Date.now() - start, attempt);
        } catch (e) { }
        await sleep(3000);
    }
    throw new Error(`等待 VS Code 插件服务超时(${Math.round(timeoutMs / 1000)}秒)`);
}

export async function probeVscodeService(initFeatures: boolean): Promise<boolean> {
    if (vscodeapiFuture.done) {
        try {
            let vscodeapi = await vscodeapiFuture.get();
            await waitWithTimeout(vscodeapi.ping(), 1000);
            if (initFeatures && lastInitializedApi !== vscodeapi) {
                await connectAndInitOnce(false);
            }
            return true;
        } catch (err) {
            lastInitializedApi = null;
            resetVscodeConnection();
        }
    }
    let connected = await probeVscodeServiceOnce(1000);
    if (!connected) return false;
    if (initFeatures) {
        try {
            await connectAndInitOnce(false);
        } catch (err) {
            console.warn('[pxseedbridge4vscode] init features failed:', err);
            lastInitializedApi = null;
            resetVscodeConnection();
            return false;
        }
    }
    return true;
}

export async function tryInitVscodeFeaturesOnce(): Promise<boolean> {
    return await probeVscodeService(true);
}

export function disableVscodeFeatures() {
    launchGeneration++;
    lastInitializedApi = null;
    let next = initChain.catch(() => { }).then(async () => {
        try {
            await disableInlineRun();
        } catch (err) { }
    });
    initChain = next.catch(() => { });
    return next;
}
