
//Code run on Worker thread and provide rpc interface.

import { getTypescriptModuleTjs } from "partic2/packageManager/nodecompat";
import { getNodeCompatApi } from "pxseedBuildScript/util";
import { Singleton } from "partic2/CodeRunner/jsutils2";
import { LocalRunCodeContext } from "partic2/CodeRunner/CodeContext";
import { RunCodeContextConnector } from "partic2/CodeRunner/RemoteCodeContext";
import { importRemoteModule } from "partic2/pxprpcClient/pxseedremotefuncs";
import { vscodeExtensionRpc } from "partic2/pxseedbridge4vscode/utils";

let sharedRunCodeContexts=new Map<string,RunCodeContextConnector>();

export async function getOrCreateSharedRunCodeContext(id:string){
    let existing=sharedRunCodeContexts.get(id);
    if(existing==null){
        let codeContext=new LocalRunCodeContext();
        existing=new RunCodeContextConnector(codeContext);
        existing.close=()=>{
            try{codeContext.close();}catch(err){}
            sharedRunCodeContexts.delete(id);
        };
        sharedRunCodeContexts.set(id,existing);
    }
    return existing;
}

let vscodeapiFuture=new Singleton(async ()=>{
    return await importRemoteModule(vscodeExtensionRpc,'partic2/vscodeTool1/vscodeapi') as typeof import('./vscodeapi')
});

export async function transpileTypescript(tscode:string,fileName?:string){
    
    let ts=await getTypescriptModuleTjs();
    let compiledCode=ts.transpile(
        tscode,
        {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022,esModuleInterop:false},
        fileName,
        [],
        '__main__'
    );
    compiledCode

    return compiledCode;
}

export async function getServerPxseedRootPath(){
    let napi=await getNodeCompatApi();
    return napi.path.join(napi.wwwroot,'..');
}

