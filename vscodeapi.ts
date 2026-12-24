
//Server side

import { ArrayWrap2, future, Task } from "partic2/jsutils1/base";
import {mkdir, readFile, realpath, writeFile} from 'fs/promises'
import {homedir} from 'os'
import {dirname} from 'path'
import type { DecorationOptions, DecorationRenderOptions, TextDocument, TextEditor, TextEditorDecorationType, Uri, ViewColumn, WebviewOptions, WebviewPanel, WebviewPanelOptions } from "vscode";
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

function buildSimpleWebviewHtml(url:string){
    let escapedUrl=url.replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
    return `
    <!DOCTYPE html>
        <head>
            <meta name="viewport" content="width=device-width, initial-scale=1.0">
        </head>
        <body style="margin:0px;padding:0px;overflow-y:hidden">
            <iframe src="${escapedUrl}" frameborder="0" style="border:0px;width:100vw;height:100vh;margin:0px"></iframe>
        </body>
        </html>`;
}

export async function openSimpleWebview(url:string,title:string){
    let panel=vscode.window.createWebviewPanel('pxseedbridge4vscode-simplewebview',title,vscode.ViewColumn.Beside,
        {enableScripts:true,retainContextWhenHidden:true})
    panel.webview.html=buildSimpleWebviewHtml(url);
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

export async function ping(){
    return true;
}

export async function showInformationMessage(message:string){
    vscode.window.showInformationMessage(message);
}

export async function showErrorMessage(message:string){
    vscode.window.showErrorMessage(message);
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

interface InlineViewObject{
    viewerUrl:string
}

interface InlineDecorationEntry{
    fileName:string,
    startLine:number,
    startCharacter:number,
    endLine:number,
    text:string,
    id:string,
    kind:InlineDecorationKind,
    viewObject?:InlineViewObject,
    inComment?:boolean
}

const viewObjectCommand='pxseedbridge4vscode.inlineRun.viewObject';
const viewConsoleOutputCommand='pxseedbridge4vscode.inlineRun.viewConsoleOutput';
const viewResultCommand='pxseedbridge4vscode.inlineRun.viewResult';
const copyResultCommand='pxseedbridge4vscode.inlineRun.copyResult';
const clearDecorationCommand='pxseedbridge4vscode.inlineRun.clearDecoration';
const inlineDecorationTypes=new Map<InlineDecorationKind,TextEditorDecorationType>();
const inlineDecorationEntries=new Map<string,Map<string,InlineDecorationEntry>>();
let sharedConsoleOutput='';
let latestRunTarget:{fileName:string,entryId:string}|null=null;

interface ResultCommentRecord{
    text:string,
    line:number
}
const resultCommentRecords=new Map<string,ResultCommentRecord>();
let documentEditQueue:Promise<any>=Promise.resolve();
let resultOutputPanel:WebviewPanel|null=null;
let resultOutputEntryKey:string|null=null;
let resultOutputText='';

function getEntryKey(fileName:string,entryId:string){
    return fileName+'\n'+entryId;
}

function enqueueDocumentEdit<T>(fn:()=>Promise<T>):Promise<T>{
    let next=documentEditQueue.then(fn,fn);
    documentEditQueue=next.then(()=>{},()=>{});
    return next;
}

async function getDocumentForEdit(fileName:string){
    let doc=vscode.workspace.textDocuments.find(d=>d.fileName===fileName);
    if(doc!=null)return doc;
    try{
        return await vscode.workspace.openTextDocument(vscode.Uri.file(fileName));
    }catch(e){
        return null;
    }
}

function findCommentLine(doc:TextDocument,suffix:string,hintLine:number){
    let lastLine=Math.max(0,doc.lineCount-1);
    let line=Math.min(Math.max(0,hintLine),lastLine);
    if(doc.lineAt(line).text.endsWith(suffix))return line;
    for(let t=0;t<doc.lineCount;t++){
        if(doc.lineAt(t).text.endsWith(suffix))return t;
    }
    return -1;
}

function applyResultComment(fileName:string,entryId:string,endLine:number,commentBody:string){
    let key=getEntryKey(fileName,entryId);
    return enqueueDocumentEdit(async ()=>{
        let doc=await getDocumentForEdit(fileName);
        if(doc==null)return;
        let old=resultCommentRecords.get(key);
        let oldLine=old?findCommentLine(doc,old.text,old.line):-1;
        let targetLine=Math.min(Math.max(0,endLine),Math.max(0,doc.lineCount-1));
        let edit=new vscode.WorkspaceEdit();
        let uri=doc.uri;
        if(oldLine>=0 && oldLine===targetLine){
            let targetText=doc.lineAt(targetLine).text;
            let oldStart=targetText.length-old!.text.length;
            let baseText=targetText.substring(0,oldStart);
            let sep=baseText.length>0 && !/\s$/.test(baseText)?' ':'';
            let suffix=sep+commentBody;
            edit.replace(uri,new vscode.Range(targetLine,oldStart,targetLine,targetText.length),suffix);
            resultCommentRecords.set(key,{text:suffix,line:targetLine});
        }else{
            if(oldLine>=0){
                let oldText=doc.lineAt(oldLine).text;
                let oldStart=oldText.length-old!.text.length;
                edit.delete(uri,new vscode.Range(oldLine,oldStart,oldLine,oldText.length));
            }
            let targetText=doc.lineAt(targetLine).text;
            let sep=targetText.length>0 && !/\s$/.test(targetText)?' ':'';
            let suffix=sep+commentBody;
            edit.insert(uri,new vscode.Position(targetLine,targetText.length),suffix);
            resultCommentRecords.set(key,{text:suffix,line:targetLine});
        }
        await vscode.workspace.applyEdit(edit);
    });
}

function removeResultComment(fileName:string,entryId:string){
    let key=getEntryKey(fileName,entryId);
    return enqueueDocumentEdit(async ()=>{
        let old=resultCommentRecords.get(key);
        if(old==null)return;
        resultCommentRecords.delete(key);
        let doc=await getDocumentForEdit(fileName);
        if(doc==null)return;
        let oldLine=findCommentLine(doc,old.text,old.line);
        if(oldLine<0)return;
        let lineText=doc.lineAt(oldLine).text;
        let oldStart=lineText.length-old.text.length;
        let edit=new vscode.WorkspaceEdit();
        edit.delete(doc.uri,new vscode.Range(oldLine,oldStart,oldLine,lineText.length));
        await vscode.workspace.applyEdit(edit);
    });
}

function buildResultHtml(text:string){
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;padding:0;font-family:monospace;font-size:13px;} .toolbar{position:sticky;top:0;display:flex;justify-content:flex-end;padding:6px 8px;background:var(--vscode-editor-background);border-bottom:1px solid var(--vscode-panel-border,#8884);} button{cursor:pointer;padding:2px 10px;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:none;border-radius:2px;} button:hover{background:var(--vscode-button-hoverBackground);} #result{margin:0;padding:8px;white-space:pre-wrap;word-break:break-word;font-family:inherit;}</style></head><body><div class="toolbar"><button id="copyBtn">复制结果</button></div><pre id="result">${escapeHtml(text)}</pre><script>const vscode=acquireVsCodeApi();document.getElementById('copyBtn').addEventListener('click',()=>vscode.postMessage({type:'copy'}));</script></body></html>`;
}

function openResultWebview(entry:InlineDecorationEntry,preserveFocus:boolean){
    resultOutputText=entry.text;
    resultOutputEntryKey=getEntryKey(entry.fileName,entry.id);
    if(resultOutputPanel==null){
        let panel=vscode.window.createWebviewPanel('pxseedbridge4vscode-result-output','pxseed 运行结果',
            vscode.ViewColumn.Beside,{enableScripts:true,retainContextWhenHidden:true});
        panel.onDidDispose(()=>{
            if(resultOutputPanel===panel){
                resultOutputPanel=null;
                resultOutputEntryKey=null;
            }
        });
        panel.webview.onDidReceiveMessage((msg)=>{
            if(msg?.type==='copy'){
                Promise.resolve(vscode.env.clipboard.writeText(resultOutputText)).catch(()=>{});
            }
        });
        resultOutputPanel=panel;
    }
    resultOutputPanel.title='pxseed 运行结果';
    resultOutputPanel.webview.html=buildResultHtml(entry.text);
    resultOutputPanel.reveal(vscode.ViewColumn.Beside,preserveFocus);
}

function closeResultWebview(fileName?:string,entryId?:string){
    if(resultOutputPanel==null||resultOutputEntryKey==null)return;
    if(fileName==null||entryId==null){
        if(fileName==null||resultOutputEntryKey.startsWith(fileName+'\n')){
            resultOutputPanel.dispose();
        }
        return;
    }
    if(resultOutputEntryKey===getEntryKey(fileName,entryId)){
        resultOutputPanel.dispose();
    }
}

function findInlineDecorationEntry(fileName:string,entryId?:string){
    let entries=inlineDecorationEntries.get(fileName);
    if(entries==null)return null;
    if(entryId!=null){
        return entries.get(entryId)??null;
    }
    let first=entries.values().next();
    return first.done?null:first.value;
}
const inlineCodeLensChanged=new vscode.EventEmitter<void>();
let objectViewerPanel:WebviewPanel|null=null;
let consoleOutputPanel:WebviewPanel|null=null;

function escapeHtml(text:string){
    return text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function buildConsoleOutputHtml(text:string){
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{margin:0;padding:0;font-family:monospace;font-size:13px;} .toolbar{position:sticky;top:0;display:flex;justify-content:flex-end;padding:6px 8px;background:var(--vscode-editor-background);border-bottom:1px solid var(--vscode-panel-border,#8884);} button{cursor:pointer;padding:2px 10px;color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:none;border-radius:2px;} button:hover{background:var(--vscode-button-hoverBackground);} #output{padding:8px;white-space:pre-wrap;word-break:break-all;}</style></head><body><div class="toolbar"><button id="clearBtn">清除输出</button></div><div id="output">${escapeHtml(text)}</div><script>const vscode=acquireVsCodeApi();document.getElementById('clearBtn').addEventListener('click',()=>vscode.postMessage({type:'clear'}));</script></body></html>`;
}

function openConsoleOutputWebview(text:string){
    if(consoleOutputPanel==null){
        let panel=vscode.window.createWebviewPanel('pxseedbridge4vscode-console-output','pxseed 控制台输出',
            vscode.ViewColumn.Beside,{enableScripts:true,retainContextWhenHidden:true});
        panel.onDidDispose(()=>{
            if(consoleOutputPanel===panel)consoleOutputPanel=null;
        });
        panel.webview.onDidReceiveMessage((msg)=>{
            if(msg?.type==='clear'){
                clearSharedConsoleOutput().catch(()=>{});
            }
        });
        consoleOutputPanel=panel;
    }
    consoleOutputPanel.webview.html=buildConsoleOutputHtml(text);
    consoleOutputPanel.reveal(vscode.ViewColumn.Beside,true);
}

async function openObjectViewerWebview(viewerUrl:string){
    if(objectViewerPanel==null){
        let panel=vscode.window.createWebviewPanel('pxseedbridge4vscode-object-viewer','pxseed 对象查看器',
            vscode.ViewColumn.Beside,{enableScripts:true,retainContextWhenHidden:true});
        panel.onDidDispose(()=>{
            if(objectViewerPanel===panel)objectViewerPanel=null;
        });
        objectViewerPanel=panel;
    }
    objectViewerPanel.webview.html=buildSimpleWebviewHtml(viewerUrl);
    objectViewerPanel.reveal(vscode.ViewColumn.Beside,true);
    return objectViewerPanel;
}

vscode.commands.registerCommand(viewObjectCommand, async (arg?:any)=>{
    let viewerUrl=typeof arg==='string'?arg:arg?.viewerUrl;
    if(typeof viewerUrl!=='string'||viewerUrl==='')return;
    try{
        await openObjectViewerWebview(viewerUrl);
    }catch(err:any){
        let msg=err?.message??String(err);
        vscode.window.showErrorMessage('打开对象查看器失败: '+msg);
    }
});

vscode.commands.registerCommand(viewConsoleOutputCommand, async (arg?:any)=>{
    if(sharedConsoleOutput==='')return;
    openConsoleOutputWebview(sharedConsoleOutput);
});

vscode.commands.registerCommand(viewResultCommand, async (arg?:any)=>{
    let fileName:string|undefined=typeof arg==='string'?arg:arg?.fileName;
    let entryId:string|undefined=arg?.entryId;
    if(fileName==null)return;
    let entry=findInlineDecorationEntry(fileName,entryId);
    if(entry==null)return;
    try{
        openResultWebview(entry,false);
    }catch(err:any){
        vscode.window.showErrorMessage('打开结果窗口失败: '+(err?.message??String(err)));
    }
});

vscode.commands.registerCommand(copyResultCommand, async (arg?:any)=>{
    let fileName:string|undefined=typeof arg==='string'?arg:arg?.fileName;
    let entryId:string|undefined=arg?.entryId;
    if(fileName==null)return;
    let entry=findInlineDecorationEntry(fileName,entryId);
    if(entry==null)return;
    try{
        await vscode.env.clipboard.writeText(entry.text);
    }catch(err:any){
        vscode.window.showErrorMessage('复制结果失败: '+(err?.message??String(err)));
    }
});

vscode.commands.registerCommand(clearDecorationCommand, async (arg?:any)=>{
    let fileName:string|undefined=typeof arg==='string'?arg:arg?.fileName;
    if(fileName==null){
        fileName=vscode.window.activeTextEditor?.document.fileName;
    }
    if(fileName!=null){
        await clearInlineDecorations({fileName,entryId:arg?.entryId});
    }
});

vscode.languages.registerCodeLensProvider([{scheme:'file'},{scheme:'untitled'}],{
    onDidChangeCodeLenses:inlineCodeLensChanged.event,
    provideCodeLenses(document:TextDocument){
        let entries=inlineDecorationEntries.get(document.fileName);
        if(entries==null||entries.size===0)return [];
        let lenses:any[]=[];
        for(let entry of entries.values()){
            let line=Math.min(Math.max(0,entry.startLine),Math.max(0,document.lineCount-1));
            let range=new vscode.Range(line,0,line,0);
            if(entry.kind!=='running'&&entry.viewObject!=null&&entry.viewObject.viewerUrl!==''){
                lenses.push(new vscode.CodeLens(range,{
                    title:'$(symbol-object) 查看完整对象',
                    command:viewObjectCommand,
                    arguments:[{viewerUrl:entry.viewObject.viewerUrl}]
                }));
            }
            let isLatestRun=latestRunTarget!=null&&latestRunTarget.fileName===document.fileName&&latestRunTarget.entryId===entry.id;
            if(isLatestRun&&sharedConsoleOutput!==''){
                let lineCount=sharedConsoleOutput.split(/\r?\n/).length;
                lenses.push(new vscode.CodeLens(range,{
                    title:`$(output) 查看控制台输出 (${lineCount})`,
                    command:viewConsoleOutputCommand
                }));
            }
            if(entry.kind!=='running'){
                if(!entry.inComment){
                    lenses.push(new vscode.CodeLens(range,{
                        title:'$(go-to-file) 查看完整结果',
                        command:viewResultCommand,
                        arguments:[{fileName:document.fileName,entryId:entry.id}]
                    }));
                    lenses.push(new vscode.CodeLens(range,{
                        title:'$(copy) 复制结果',
                        command:copyResultCommand,
                        arguments:[{fileName:document.fileName,entryId:entry.id}]
                    }));
                }
                lenses.push(new vscode.CodeLens(range,{
                    title:'$(trash) 清除结果显示',
                    command:clearDecorationCommand,
                    arguments:[{fileName:document.fileName,entryId:entry.id}]
                }));
            }
        }
        return lenses;
    }
});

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
    let entries=inlineDecorationEntries.get(editor.document.fileName);
    for(let kind of ['running','output','error'] as InlineDecorationKind[]){
        let type=getInlineDecorationType(kind);
        let options:DecorationOptions[]=[];
        if(entries!=null && kind==='running'){
            for(let entry of entries.values()){
                if(entry.kind===kind){
                    options.push(buildInlineDecorationOption(editor,entry));
                }
            }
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
    entryId?:string,
    startLine:number,
    startCharacter?:number,
    endLine:number,
    text:string,
    kind?:InlineDecorationKind,
    latest?:boolean,
    viewObject?:InlineViewObject,
    asComment?:boolean
}

export async function setInlineDecoration(args:InlineDecorationArgs){
    let kind=args.kind??'output';
    let entryId=args.entryId??`${args.startLine}:${args.startCharacter??0}:${args.endLine}`;
    let entries=inlineDecorationEntries.get(args.fileName);
    if(entries==null){
        entries=new Map();
        inlineDecorationEntries.set(args.fileName,entries);
    }
    let inComment=kind==='output'&&args.asComment===true;
    entries.set(entryId,{
        id:entryId,
        fileName:args.fileName,
        startLine:args.startLine,
        startCharacter:args.startCharacter??0,
        endLine:args.endLine,
        text:args.text,
        kind,
        viewObject:args.viewObject,
        inComment
    });
    let entry=entries.get(entryId)!;
    if(args.latest===true){
        latestRunTarget={fileName:args.fileName,entryId};
    }
    applyInlineDecorationsToFile(args.fileName);
    inlineCodeLensChanged.fire();
    if(inComment){
        //Short scalar result is inserted as a document comment so it can be selected and copied.
        await applyResultComment(args.fileName,entryId,args.endLine,`// ${entry.text}`).catch((err)=>{
            console.warn('[pxseed inline run] insert result comment failed:',err);
        });
    }else if(kind!=='running'){
        await removeResultComment(args.fileName,entryId).catch((err)=>{
            console.warn('[pxseed inline run] remove result comment failed:',err);
        });
        //Non-short result opens in the result webview automatically.
        try{
            openResultWebview(entry,true);
        }catch(err){
            console.warn('[pxseed inline run] open result webview failed:',err);
        }
    }
    return true;
}

export async function setSharedConsoleOutput(consoleOutput:string){
    sharedConsoleOutput=typeof consoleOutput==='string'?consoleOutput:'';
    if(consoleOutputPanel!=null){
        consoleOutputPanel.webview.html=buildConsoleOutputHtml(sharedConsoleOutput);
    }
    if(latestRunTarget!=null){
        applyInlineDecorationsToFile(latestRunTarget.fileName);
    }
    inlineCodeLensChanged.fire();
    return true;
}

export async function appendSharedConsoleOutput(text:string){
    if(typeof text!=='string'||text==='')return true;
    sharedConsoleOutput=sharedConsoleOutput===''?text:sharedConsoleOutput+'\n'+text;
    if(sharedConsoleOutput.length>20000){
        sharedConsoleOutput=sharedConsoleOutput.slice(-20000);
    }
    if(consoleOutputPanel!=null){
        consoleOutputPanel.webview.html=buildConsoleOutputHtml(sharedConsoleOutput);
    }
    if(latestRunTarget!=null){
        applyInlineDecorationsToFile(latestRunTarget.fileName);
    }
    inlineCodeLensChanged.fire();
    return true;
}

export async function clearSharedConsoleOutput(){
    sharedConsoleOutput='';
    if(consoleOutputPanel!=null){
        consoleOutputPanel.webview.html=buildConsoleOutputHtml('');
    }
    if(latestRunTarget!=null){
        applyInlineDecorationsToFile(latestRunTarget.fileName);
    }
    inlineCodeLensChanged.fire();
    return true;
}

export async function clearInlineDecorations(args?:{fileName?:string,entryId?:string}){
    if(args?.fileName!=undefined){
        if(args.entryId!=undefined){
            let entries=inlineDecorationEntries.get(args.fileName);
            if(entries!=null){
                entries.delete(args.entryId);
                if(entries.size===0){
                    inlineDecorationEntries.delete(args.fileName);
                }
            }
            await removeResultComment(args.fileName,args.entryId).catch(()=>{});
            closeResultWebview(args.fileName,args.entryId);
            if(latestRunTarget!=null&&latestRunTarget.fileName===args.fileName&&latestRunTarget.entryId===args.entryId){
                latestRunTarget=null;
            }
        }else{
            let entries=inlineDecorationEntries.get(args.fileName);
            let entryIds:Array<string>=[];
            if(entries!=null){
                entryIds=Array.from(entries.keys());
            }
            await Promise.all(entryIds.map(entryId=>removeResultComment(args.fileName!,entryId).catch(()=>{})));
            inlineDecorationEntries.delete(args.fileName);
            closeResultWebview(args.fileName);
            if(latestRunTarget!=null&&latestRunTarget.fileName===args.fileName){
                latestRunTarget=null;
            }
        }
        applyInlineDecorationsToFile(args.fileName);
    }else{
        let removals:Array<Promise<any>>=[];
        for(let [fileName,entries] of inlineDecorationEntries){
            for(let entryId of entries.keys()){
                removals.push(removeResultComment(fileName,entryId).catch(()=>{}));
            }
        }
        await Promise.all(removals);
        inlineDecorationEntries.clear();
        closeResultWebview();
        sharedConsoleOutput='';
        latestRunTarget=null;
        for(let editor of vscode.window.visibleTextEditors){
            applyInlineDecorations(editor);
        }
    }
    inlineCodeLensChanged.fire();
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
    if(inlineDecorationEntries.delete(doc.fileName)){
        inlineCodeLensChanged.fire();
    }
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




