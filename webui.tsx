
import * as React from 'preact'
import { openNewWindow } from 'partic2/pComponentUi/workspace'
import { requirejs } from 'partic2/jsutils1/base';
import { BuildUrlFromJsEntryModule, GetJsEntry } from 'partic2/jsutils1/webutils';
import { setBaseWindowView } from 'partic2/pComponentUi/workspace';
import { vscodeExtensionRpc } from './utils';
import { importRemoteModule } from 'partic2/pxprpcClient/pxseedremotefuncs';

const __name__=requirejs.getLocalRequireModule(require);

async function openNotebookWebuiInVscode(){
    let vscodeapi=await importRemoteModule(vscodeExtensionRpc,'partic2/pxseedbridge4vscode/vscodeapi') as typeof import('./vscodeapi');
    let url1=BuildUrlFromJsEntryModule('pxseedServer2023/webentry','__redirectjsentry=partic2%2fpxseedbridge4vscode%2fpxseednotebook');
    await vscodeapi.openSimpleWebview(globalThis.window.location.origin+url1,'Notebook');
}

async function openInlineRunInVscode(){
    let {enableInlineRun}=await import('partic2/pxseedbridge4vscode/inlineRun');
    await enableInlineRun();
}

async function openNotebookWebuiInBrowser(){
    let url1=BuildUrlFromJsEntryModule('partic2/pxseedbridge4vscode/pxseednotebook');
    globalThis.window.open(url1,'_blank');
}

//Open from packageManager.
export function main(args:string){
    if(args=='webui'){
        openNewWindow(<div>
        <div><a href="javascript:;" onClick={openNotebookWebuiInVscode}>
            Open Notebook Webui in VSCode
        </a></div>
        <div><a href="javascript:;" onClick={openNotebookWebuiInBrowser}>
            Open Notebook Webui in Browser
        </a></div>
        <div><a href="javascript:;" onClick={openInlineRunInVscode}>
            Open Inline Run in VSCode (Ctrl+Enter)
        </a></div>
        </div>);
    }
}
