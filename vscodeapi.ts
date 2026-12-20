
//Server side

import { ArrayWrap2, future, Task } from "partic2/jsutils1/base";
import {readFile, realpath, writeFile} from 'fs/promises'
import {homedir} from 'os'
import type { ViewColumn, WebviewOptions, WebviewPanel, WebviewPanelOptions } from "vscode";
import { RpcSerializeMagicMark } from "partic2/pxprpcClient/registry";

import {onCustomCommand, vscode} from 'partic2/pxseedbridge4vscode/extensionEntry';

export async function getKeybindingFile(){
    if(process.platform=='win32'){
        return `${process.env.APPDATA}\\Code\\User\\keybindings.json`
    }else if(process.platform=='linux'){
        return `${homedir()}/.config/Code/User/keybindings.json`
    }else if(process.platform=='darwin'){
        return `${homedir()}/Library/Application Support/Code/User/keybindings.json`
    }
    throw new Error(`Unknown platform ${process.platform}`)
}

export async function registerKeyboardShortcut(key:string){
    let json=new Function('return '+(
        await readFile(await getKeybindingFile(),{encoding:'utf-8'})).replace(/^(\/\/.+)/,'').replace(/^(\/\/.+)?\s*/,''))();
    let keyCfg={key:key,command:'pxprpc4vscode-server.customCommand',args:{command:'keyboardShortcut',key:key}};
    let found=false;
    for(let t2 of ArrayWrap2.IntSequence(0,json.length)){
        let t1=json[t2];
        if(t1.key==key){
            json[t2]=keyCfg;
            found=true;
            break;
        }
    }
    if(!found){
        json.push(keyCfg);
    }
    await writeFile(await getKeybindingFile(),JSON.stringify(json),{encoding:'utf-8'});
}

export class RemoteWebview{
    [RpcSerializeMagicMark]={}
    panel?:WebviewPanel
}

export async function openSimpleWebview(url:string,title:string){
    let panel=vscode.window.createWebviewPanel('pxprpc4vscode-simplewebview',title,vscode.ViewColumn.Beside,{enableScripts:true})
    panel.webview.html=`
    <!DOCTYPE html>
        <head>
            <meta charset="UTF-8">
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
        </head>
        <body style="margin:0px;padding:0px;overflow-y:hidden">
            <iframe src="${url}" frameborder="0" style="border:0px;width:100vw;height:100vh;margin:0px"></iframe>
        </body>
        </html>`
    let r=new RemoteWebview();
    r.panel=panel;
    return r;
}

export async function webviewSetHtml(webview:RemoteWebview,html:string){
    if(webview.panel){
        webview.panel.webview.html=html;
    }
}

export async function saveAll(){
    vscode.workspace.saveAll(false);
}

export async function getEditingFile(){
    let activeEditor=vscode.window.activeTextEditor;
    if(activeEditor!=null){
        return {
            fileName:activeEditor.document.fileName,
            select:{
                start:{line:activeEditor.selection.start.line,character:activeEditor.selection.start.character},
                end:{line:activeEditor.selection.end.line,character:activeEditor.selection.end.character}
            }
        }
    }else{
        return null;
    }
}

let eventHandlers=new Array<future<[string,any]>>();

export async function waitEvent(){
    let fut=new future<[string,any]>();
    eventHandlers.push(fut);
    let [type,data]=await fut.get();
    return {type,data};
}

export function postEvent(type:string,data:any){
    for(let t1 of eventHandlers){
        t1.setResult([type,data])
    }
    eventHandlers.splice(0,eventHandlers.length);
}


vscode!.workspace.onDidSaveTextDocument((e)=>{
    postEvent('workspace.onDidSaveNotebookDocument',e)
});

onCustomCommand.set('keyboardShortcut',(args)=>{
    postEvent('keyboardShortcut',{args})
})




