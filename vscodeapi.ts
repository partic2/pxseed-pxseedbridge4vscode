
//Server side

import { ArrayWrap2, future, Task } from "partic2/jsutils1/base";
import {mkdir, readFile, realpath, writeFile} from 'fs/promises'
import {homedir} from 'os'
import {dirname} from 'path'
import type { ViewColumn, WebviewOptions, WebviewPanel, WebviewPanelOptions } from "vscode";
import { RpcSerializeMagicMark } from "partic2/pxprpcClient/registry";

import {onCustomCommand, vscode} from 'partic2/pxseedbridge4vscode/extensionEntry';

// Known VS Code derivatives, mapped from app/product name to their user data folder name.
const knownEditorDataDirNames:Record<string,string>={
    'visual studio code':'Code',
    'visual studio code - insiders':'Code - Insiders',
    'code':'Code',
    'code-insiders':'Code - Insiders',
    'code - oss':'Code - OSS',
    'vscodium':'VSCodium',
    'vscodium - insiders':'VSCodium - Insiders',
    'trae':'Trae',
    'trae cn':'Trae CN',
    'cursor':'Cursor',
    'windsurf':'Windsurf',
    'positron':'Positron',
};

function joinPath(base:string,sub:string){
    let sep=base.includes('\\')?'\\':'/';
    return base.replace(/[\\/]+$/,'')+sep+sub;
}

function getUserDataDirFromArgs(argv:string[]){
    for(let i=0;i<argv.length;i++){
        let arg=argv[i];
        if(arg.startsWith('--user-data-dir=')){
            let dir=arg.substring('--user-data-dir='.length);
            if(dir!='') return dir;
        }else if(arg=='--user-data-dir' && i+1<argv.length){
            return argv[i+1];
        }
    }
    return undefined;
}

function getVscodeAppName(){
    try{
        return vscode.env?.appName??'';
    }catch(e){
        return '';
    }
}

function getExecBaseName(){
    let execPath=process.execPath??'';
    let base=execPath.replace(/\\/g,'/').split('/').pop()??'';
    return base.replace(/\.(exe|app)$/i,'');
}

function isCodeServer(appName:string,productNameShort?:string){
    if(/code-server/i.test(appName)) return true;
    if(productNameShort!=undefined && /code-server/i.test(productNameShort)) return true;
    try{
        if(/code-server/i.test(vscode.env?.uriScheme??'')) return true;
    }catch(e){}
    let envConfig=process.env.CODE_SERVER_CONFIG;
    if(envConfig!=undefined && envConfig!='') return true;
    for(let value of [process.execPath,process.env.VSCODE_CWD,process.env.VSCODE_AGENT_FOLDER,process.env.VSCODE_PROXY_URI]){
        if(value!=undefined && /code-server/i.test(value)) return true;
    }
    return false;
}

async function getProductNameShort(){
    try{
        let appRoot=vscode.env?.appRoot;
        if(appRoot==undefined || appRoot=='') return undefined;
        let product=JSON.parse(await readFile(joinPath(appRoot,'product.json'),{encoding:'utf-8'}));
        if(typeof product?.nameShort=='string' && product.nameShort.trim()!=''){
            return product.nameShort.trim();
        }
    }catch(e){}
    return undefined;
}

function getEditorDataDirName(productNameShort?:string){
    let name=productNameShort?.trim()??'';
    if(name==''){
        name=getVscodeAppName().trim();
    }
    if(name==''){
        name=(process.env.TRAE_BRAND_NAME??'').trim();
    }
    if(name==''){
        name=getExecBaseName().trim();
    }
    let known=knownEditorDataDirNames[name.toLowerCase()];
    return known??name;
}

function getEditorBaseDir(dirName:string){
    if(process.platform=='win32'){
        let appData=process.env.APPDATA;
        if(appData==undefined || appData==''){
            appData=joinPath(joinPath(homedir(),'AppData'),'Roaming');
        }
        return joinPath(appData,dirName);
    }else if(process.platform=='linux'){
        let configHome=process.env.XDG_CONFIG_HOME;
        if(configHome==undefined || configHome==''){
            configHome=joinPath(homedir(),'.config');
        }
        return joinPath(configHome,dirName);
    }else if(process.platform=='darwin'){
        return joinPath(joinPath(joinPath(homedir(),'Library'),'Application Support'),dirName);
    }
    throw new Error(`Unknown platform ${process.platform}`)
}

function getCodeServerDataDir(){
    if(process.platform=='win32'){
        let localAppData=process.env.LOCALAPPDATA;
        if(localAppData==undefined || localAppData==''){
            localAppData=joinPath(joinPath(homedir(),'AppData'),'Local');
        }
        return joinPath(localAppData,'code-server');
    }else if(process.platform=='linux'){
        let dataHome=process.env.XDG_DATA_HOME;
        if(dataHome==undefined || dataHome==''){
            dataHome=joinPath(joinPath(homedir(),'.local'),'share');
        }
        return joinPath(dataHome,'code-server');
    }else if(process.platform=='darwin'){
        return joinPath(joinPath(joinPath(homedir(),'Library'),'Application Support'),'code-server');
    }
    throw new Error(`Unknown platform ${process.platform}`)
}

export async function getKeybindingFile(){
    let userDataDir=getUserDataDirFromArgs(process.argv);
    let productNameShort=await getProductNameShort();
    if(userDataDir==undefined){
        if(isCodeServer(getVscodeAppName(),productNameShort)){
            userDataDir=getCodeServerDataDir();
        }else{
            userDataDir=getEditorBaseDir(getEditorDataDirName(productNameShort));
        }
    }
    return joinPath(joinPath(userDataDir,'User'),'keybindings.json');
}

function parseKeybindings(content:string){
    let text=content.replace(/^\uFEFF/,'');
    text=text.replace(/^(?:\s*\/\/[^\n]*(?:\n|$))+/,'').trim();
    if(text==''){
        return [];
    }
    let parsed=new Function('return '+text)();
    return Array.isArray(parsed)?parsed:[];
}

export async function registerKeyboardShortcut(key:string){
    let keybindingFile=await getKeybindingFile();
    let json:any[]=[];
    try{
        json=parseKeybindings(await readFile(keybindingFile,{encoding:'utf-8'}));
    }catch(err:any){
        if(err?.code!='ENOENT') throw err;
    }
    let keyCfg={key:key,command:'pxseedbridge4vscode.customCommand',args:{command:'keyboardShortcut',key:key}};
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
    await mkdir(dirname(keybindingFile),{recursive:true});
    await writeFile(keybindingFile,JSON.stringify(json),{encoding:'utf-8'});
}

export class RemoteWebview{
    [RpcSerializeMagicMark]={}
    panel?:WebviewPanel
}

export async function openSimpleWebview(url:string,title:string){
    vscode.window.createTextEditorDecorationType
    let panel=vscode.window.createWebviewPanel('pxseedbridge4vscode-simplewebview',title,vscode.ViewColumn.Beside,
        {enableScripts:true,retainContextWhenHidden:true})
    panel.webview.html=`
    <!DOCTYPE html>
        <head>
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




