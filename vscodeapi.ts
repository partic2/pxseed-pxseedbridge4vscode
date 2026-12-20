
//Server side

import { ArrayWrap2, future, Task } from "partic2/jsutils1/base";
import {mkdir, readFile, realpath, writeFile} from 'fs/promises'
import {homedir} from 'os'
import {dirname} from 'path'
import type { DecorationOptions, DecorationRenderOptions, TextEditor, TextEditorDecorationType, ViewColumn, WebviewOptions, WebviewPanel, WebviewPanelOptions } from "vscode";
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
    return await vscode.workspace.saveAll(false);
}

export async function showInformationMessage(message:string){
    return await vscode.window.showInformationMessage(message);
}

export async function showErrorMessage(message:string){
    return await vscode.window.showErrorMessage(message);
}

export async function getEditingFile(){
    let activeEditor=vscode.window.activeTextEditor;
    if(activeEditor!=null){
        return {
            fileName:activeEditor.document.fileName,
            text:activeEditor.document.getText(),
            select:{
                start:{line:activeEditor.selection.start.line,character:activeEditor.selection.start.character},
                end:{line:activeEditor.selection.end.line,character:activeEditor.selection.end.character}
            }
        }
    }else{
        return null;
    }
}

export type InlineDecorationKind='running'|'output'|'error';

interface InlineDecorationEntry{
    startLine:number,
    startCharacter:number,
    endLine:number,
    text:string,
    kind:InlineDecorationKind
}

const inlineDecorationTypes=new Map<InlineDecorationKind,TextEditorDecorationType>();
const inlineDecorationEntries=new Map<string,InlineDecorationEntry>();

function getInlineDecorationType(kind:InlineDecorationKind){
    let existing=inlineDecorationTypes.get(kind);
    if(existing!=null)return existing;
    let options:DecorationRenderOptions={
        rangeBehavior:vscode.DecorationRangeBehavior.ClosedClosed
    };
    if(kind==='running'){
        options.backgroundColor='rgba(128,128,128,0.08)';
    }else if(kind==='output'){
        options.backgroundColor='rgba(0,160,80,0.06)';
    }else{
        options.backgroundColor='rgba(220,50,50,0.08)';
    }
    let created=vscode.window.createTextEditorDecorationType(options);
    inlineDecorationTypes.set(kind,created);
    return created;
}

function getInlineDecorationTextColor(kind:InlineDecorationKind){
    if(kind==='error')return new vscode.ThemeColor('errorForeground');
    if(kind==='output')return new vscode.ThemeColor('terminal.ansiGreen');
    return new vscode.ThemeColor('editorCodeLens.foreground');
}

function buildInlineDecorationOption(editor:TextEditor,entry:InlineDecorationEntry):DecorationOptions{
    let doc=editor.document;
    let lastLine=Math.max(0,doc.lineCount-1);
    let startLine=Math.min(Math.max(0,entry.startLine),lastLine);
    let endLine=Math.min(Math.max(startLine,entry.endLine),lastLine);
    let startChar=Math.min(Math.max(0,entry.startCharacter),doc.lineAt(startLine).text.length);
    let endChar=doc.lineAt(endLine).text.length;
    //Decoration range must not be empty.
    if(startLine===endLine && startChar>=endChar && endChar>0){
        startChar=endChar-1;
    }
    let range=new vscode.Range(startLine,startChar,endLine,endChar);
    return {
        range,
        hoverMessage:entry.text,
        renderOptions:{
            after:{
                contentText:entry.text,
                color:getInlineDecorationTextColor(entry.kind),
                fontStyle:'italic',
                margin:'0 0 0 1.5em'
            }
        }
    };
}

function applyInlineDecorations(editor:TextEditor){
    let entry=inlineDecorationEntries.get(editor.document.fileName);
    for(let kind of ['running','output','error'] as InlineDecorationKind[]){
        let type=getInlineDecorationType(kind);
        let options:DecorationOptions[]=[];
        if(entry!=null && entry.kind===kind){
            options.push(buildInlineDecorationOption(editor,entry));
        }
        editor.setDecorations(type,options);
    }
}

function applyInlineDecorationsToFile(fileName:string){
    for(let editor of vscode.window.visibleTextEditors){
        if(editor.document.fileName===fileName){
            applyInlineDecorations(editor);
        }
    }
}

export interface InlineDecorationArgs{
    fileName:string,
    startLine:number,
    startCharacter?:number,
    endLine:number,
    text:string,
    kind?:InlineDecorationKind
}

export async function setInlineDecoration(args:InlineDecorationArgs){
    let kind=args.kind??'output';
    inlineDecorationEntries.set(args.fileName,{
        startLine:args.startLine,
        startCharacter:args.startCharacter??0,
        endLine:args.endLine,
        text:args.text,
        kind
    });
    applyInlineDecorationsToFile(args.fileName);
    return true;
}

export async function clearInlineDecorations(args?:{fileName?:string}){
    if(args?.fileName!=undefined){
        inlineDecorationEntries.delete(args.fileName);
        applyInlineDecorationsToFile(args.fileName);
    }else{
        inlineDecorationEntries.clear();
        for(let editor of vscode.window.visibleTextEditors){
            applyInlineDecorations(editor);
        }
    }
    return true;
}

vscode.window.onDidChangeVisibleTextEditors((editors)=>{
    for(let editor of editors){
        if(inlineDecorationEntries.has(editor.document.fileName)){
            applyInlineDecorations(editor);
        }
    }
});

vscode.workspace.onDidCloseTextDocument((doc)=>{
    inlineDecorationEntries.delete(doc.fileName);
});

interface EventWaiter{
    fut:future<[string,any]>,
    filter?:string
}
let eventHandlers=new Array<EventWaiter>();

export async function waitEvent():Promise<{type:string,data:any}>;
export async function waitEvent(filter:'keyboardShortcut'):Promise<{type:string,data:any}|null>;
export async function waitEvent(filter?:string):Promise<{type:string,data:any}|null>{
    let fut=new future<[string,any]>();
    let waiter:EventWaiter={fut,filter};
    eventHandlers.push(waiter);
    if(filter==null){
        let [type,data]=await fut.get();
        return {type,data};
    }
    let timeoutId:any=null;
    let timeoutPromise=new Promise<'timeout'>((resolve)=>{
        timeoutId=setTimeout(()=>resolve('timeout'),15000);
    });
    let result=await Promise.race([fut.get(),timeoutPromise]);
    if(result==='timeout'){
        //Drop stale waiters (e.g. from a closed webview page) so shortcuts aren't lost.
        let idx=eventHandlers.indexOf(waiter);
        if(idx>=0)eventHandlers.splice(idx,1);
        return null;
    }
    if(timeoutId!=null)clearTimeout(timeoutId);
    return {type:result[0],data:result[1]};
}

export function postEvent(type:string,data:any){
    if(type==='keyboardShortcut'){
        //Prefer consumers that explicitly wait for shortcuts, so the inline run page
        //and the notebook page don't handle the same shortcut at the same time.
        let idx=eventHandlers.findIndex(w=>w.filter==='keyboardShortcut');
        if(idx<0 && eventHandlers.length>0)idx=eventHandlers.length-1;
        if(idx>=0){
            let waiter=eventHandlers.splice(idx,1)[0];
            waiter.fut.setResult([type,data]);
            return;
        }
    }
    let remaining:EventWaiter[]=[];
    for(let waiter of eventHandlers){
        if(waiter.filter==null || waiter.filter===type){
            waiter.fut.setResult([type,data]);
        }else{
            remaining.push(waiter);
        }
    }
    eventHandlers=remaining;
}


vscode!.workspace.onDidSaveTextDocument((e)=>{
    postEvent('workspace.onDidSaveNotebookDocument',e)
});

onCustomCommand.set('keyboardShortcut',(args)=>{
    postEvent('keyboardShortcut',{args})
})




