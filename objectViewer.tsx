//Object viewer page loaded in the VS Code object viewer webview.

import * as React from 'preact';
import { render } from 'preact';
import { ObjectViewer } from 'partic2/CodeRunner/Component1';
import { inspectCodeContextVariable, RemoteCodeContextInspector } from 'partic2/CodeRunner/Inspector';
import { importRemoteModule } from 'partic2/pxprpcClient/pxseedremotefuncs';
import { addClient, getRegistered, ServerHostRpcName, ServerHostWorker1RpcName, __name__ as registryModuleName } from 'partic2/pxprpcClient/registry';
import { GetJsEntry, GetUrlQueryVariable } from 'partic2/jsutils1/webutils';
import { getPxseedUrl } from 'pxseedServer2023/webentry';

//Register clients in memory only, so it works even when third-party iframe storage is restricted.
async function ensureWorker1Client(key: string | null) {
    if (await getRegistered(ServerHostRpcName) == null) {
        let { pxprpcUrl } = await getPxseedUrl();
        if (key != null) {
            pxprpcUrl += '?key=' + key;
        }
        await addClient({ url: pxprpcUrl, name: ServerHostRpcName, persistent: false });
    }
    if (await getRegistered(ServerHostWorker1RpcName) == null) {
        //Must match the worker name used by addDefaultPxseedJsBuiltinRpcClient in registry.
        await addClient({
            url: 'iooverpxprpc:' + ServerHostRpcName + '/' + encodeURIComponent('webworker:' + registryModuleName + '/worker/1'),
            name: ServerHostWorker1RpcName,
            persistent: false
        });
    }
    let info = await getRegistered(ServerHostWorker1RpcName);
    if (info == null) {
        throw new Error(`RPC client "${ServerHostWorker1RpcName}" not found.`);
    }
    return await info.ensureConnected();
}

async function loadObject() {
    let key = GetUrlQueryVariable('__pxprpcKey');
    let ctxId = GetUrlQueryVariable('__ctxId');
    let variableName = GetUrlQueryVariable('__var');
    if (ctxId == null || ctxId === '' || variableName == null || variableName === '') {
        throw new Error('missing __ctxId or __var url argument.');
    }
    let client1 = await ensureWorker1Client(key);
    let workerSide = await importRemoteModule(client1, 'partic2/pxseedbridge4vscode/workerSide') as any;
    let connector = await workerSide.getOrCreateSharedRunCodeContext(ctxId);
    let proxyCodeContext: any = {
        callFunction: (func: any, args: any[]) => connector.callFunction(func, args)
    };
    let inspector = new RemoteCodeContextInspector(proxyCodeContext);
    let rootObject = await inspectCodeContextVariable(inspector, [variableName], { maxDepth: 1, maxKeyCount: 100 });
    return { variableName, rootObject };
}

async function main() {
    document.title = 'pxseed 对象查看器';
    let root = document.createElement('div');
    root.style.cssText = 'padding:10px;height:100vh;box-sizing:border-box;overflow:auto;font-size:13px;';
    document.body.style.margin = '0';
    document.body.style.fontFamily = 'sans-serif';
    document.body.appendChild(root);
    render(<div>Loading...</div>, root);
    try {
        let { variableName, rootObject } = await loadObject();
        render(<div>
            <div style={{ fontWeight: 'bold', marginBottom: '8px' }}>pxseed 对象查看器</div>
            <ObjectViewer name={variableName} object={rootObject} variableName='' />
        </div>, root);
    } catch (err: any) {
        render(<div style={{ color: '#c33', whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>
            {'Failed to load object: ' + (err?.stack ?? String(err))}
        </div>, root);
    }
}

if (GetJsEntry() == 'partic2/pxseedbridge4vscode/objectViewer') {
    main();
}
