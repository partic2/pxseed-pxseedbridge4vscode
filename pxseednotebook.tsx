
import { RemoteRunCodeContext } from 'partic2/CodeRunner/RemoteCodeContext'
import {} from 'partic2/CodeRunner/RemoteCodeContext'
import { future, requirejs, sleep } from 'partic2/jsutils1/base'
import { DynamicPageCSSManager, GetJsEntry, GetPersistentConfig, path, SavePersistentConfig } from 'partic2/jsutils1/webutils'
import { css, DomRootComponent, ReactRefEx, ReactRender } from 'partic2/pComponentUi/domui'
import { __internal__ as notebooki} from 'partic2/JsNotebook/notebook'
import * as React from 'preact'
import { CodeContextEvent, LocalRunCodeContext, RunCodeContext } from 'partic2/CodeRunner/CodeContext'
import { ClientInfo, OnlyAsyncFunctionProps, ServerHostWorker1Rpc, ServerHostWorker1RpcName, WebWorker1RpcName, easyCallRemoteJsonFunction, getAttachedRemoteRigstryFunction, getPersistentRegistered, importRemoteModule } from 'partic2/pxprpcClient/registry'


import { getSimpleFileSystemFromPxprpc, SimpleFileSystem } from 'partic2/CodeRunner/JsEnviron'
import { setBaseWindowView } from 'partic2/pComponentUi/workspace'
import { buildTjs } from 'partic2/tjshelper/tjsbuilder'
import { prompt } from 'partic2/pComponentUi/window'
import { SimpleReactForm1 } from 'partic2/pComponentUi/input'
import { setupAsyncHook, Singleton } from 'partic2/CodeRunner/jsutils2'

import {vscodeExtensionRpc} from 'partic2/pxseedbridge4vscode/utils'


const __name__=requirejs.getLocalRequireModule(require);

setupAsyncHook();

let {RunCodeReplView}=notebooki;

interface persistentConfig{
    lastChooseRpcName?:string
    runMode?:'file'|'block',
    autoBuild?:'none'|'build only'|'build and unload'
}

let vscodeapiFuture=new Singleton(async ()=>{
    return await importRemoteModule(vscodeExtensionRpc,'partic2/pxseedbridge4vscode/vscodeapi') as typeof import('partic2/pxseedbridge4vscode/vscodeapi')
});

let packageMiscFuture=new Singleton(async ()=>{
    return await importRemoteModule(ServerHostWorker1Rpc,'partic2/packageManager/misc') as typeof import('partic2/packageManager/misc');
});

let workerSideFuture=new Singleton(async ()=>{
    return await importRemoteModule(ServerHostWorker1Rpc,'partic2/pxseedbridge4vscode/workerSide') as typeof import('partic2/pxseedbridge4vscode/workerSide');
})

class MainRunTsModView extends React.Component<{},{
    rpcName?:string,codeContext?:RunCodeContext,remoteFileSystem:SimpleFileSystem|null,
    error?:string,runMode:'file'|'block',autoBuild:'none'|'build only'|'build and unload'
}>{
    inited=false;
    localDiskFileSystem?:SimpleFileSystem
    remoteWwwRoot='';
    constructor(prop:any,ctx:any){
        super(prop,ctx);
        this.setState({remoteFileSystem:null,runMode:'file',autoBuild:'none'})
    }
    vscodeEventLoop=async ()=>{
        let vscodeapi=await vscodeapiFuture.get();
        while(true){
            let {type,data}=await vscodeapi.waitEvent()
            if(type==='keyboardShortcut'){
                if(data.args.key=='ctrl+enter'){
                    if(this.state.runMode=='block'){
                        this.handleRunBlockRequest()
                    }else{
                        this.handleRunFileRequest()
                    }
                }
            }else if(type=='workspace.onDidSaveNotebookDocument'){
                let filePath=data.fileName as string;
                if(this.state.autoBuild!=='none'){
                    let {sourceRoot,outputRoot,pkgName}=await easyCallRemoteJsonFunction(ServerHostWorker1Rpc,'partic2/packageManager/misc','buildPackageContainFile',[filePath]) as Record<string,string>;
                    if(this.state.remoteFileSystem!=null){
                        await this.crossFsCopy(this.localDiskFileSystem!,this.state.remoteFileSystem,outputRoot+'/'+pkgName,this.remoteWwwRoot+'/'+pkgName);
                    }
                    if(this.state.autoBuild==='build and unload' && /.tsx?$/.test(filePath)){
                        let modName=filePath.replace(/.tsx?$/,'').substring(sourceRoot.length+1).replace(/\\/g,'/');
                        if(this.state.codeContext!=undefined){
                            let replView=await this.rref.replView.waitValid();
                            await replView.doRunCode(`requirejs.undef('${modName}')`);
                        }
                    }
                }
            }
        }
    }
    async crossFsCopy(src:SimpleFileSystem,dst:SimpleFileSystem,srcPath:string,dstPath:string){
        if(await src.filetype(srcPath)=='dir'){
            let children=await src.listdir(srcPath);
            for(let ch of children){
                if(ch.type=='dir'){
                    await this.crossFsCopy(src,dst,srcPath+'/'+ch.name,dstPath+'/'+ch.name);
                }else if(ch.type=='file'){
                    let data=await src.readAll(srcPath+'/'+ch.name);
                    await dst.writeAll(dstPath+'/'+ch.name,data!);
                }
            }
        }else{
            let data=await src.readAll(srcPath);
            await dst.writeAll(dstPath,data!);
        }
    }
    async handleRunBlockRequest(){
        let vscodeapi=await vscodeapiFuture.get();
        await vscodeapi.saveAll();
        let editingFile=await vscodeapi.getEditingFile();
        
        if(editingFile!=undefined){
            let tjs=await buildTjs();
            let code=(new TextDecoder().decode(await tjs.readFile(editingFile.fileName))).split(/\n/);
            let importDecl:string[]=[]
            for(let t1 of code){
                if(t1.match(/^import[ \{\*]/)!=null && t1.match(/^import\s+type/)==null){
                    let relMod=t1.match(/['"](\..+)['"][\s;]+$/);
                    if(relMod!=null){
                        t1=t1.substring(0,relMod.index)+t1.substring(relMod.index!).replace(relMod[1],path.join(await this.getypescriptFileModuleName(editingFile.fileName),'..',relMod[1]))
                    }
                    importDecl.push(t1);
                }
            }
            if(importDecl.length>0){
                await this.state.codeContext?.runCode(importDecl.join('\n'));
            }
            let {start,end}=editingFile.select;
            let selectedCode:string[]=[];
            if(start.line===end.line){
                if(start.character===end.character){
                    let startLine=0;
                    let endLine=0;
                    for(let t1=start.line;t1>=0;t1--){
                        if(/^[\s]*$/.test(code[t1])){
                            startLine=t1+1;
                            break;
                        }
                    }
                    for(let t1=end.line;t1<code.length;t1++){
                        if(/^[\s]*$/.test(code[t1])){
                            endLine=t1-1;
                            break;
                        }
                    }
                    for(let t1=startLine;t1<=endLine;t1++){
                        selectedCode.push(code[t1]);
                    }
                }else{
                    selectedCode.push(code[start.line].substring(start.character,end.character));
                }
            }else{
                selectedCode.push(code[start.line].substring(start.character));
                for(let t1=start.line+1;t1<end.line;t1++){
                    selectedCode.push(code[t1]);
                }
                selectedCode.push(code[end.line].substring(0,end.character));
            }
            let concatCode=selectedCode.join('\n');
            let compiledCode=concatCode;
            compiledCode=await (await workerSideFuture.get()).transpileTypescript(concatCode,editingFile.fileName) ;
            compiledCode=compiledCode.replace(/[^0-9a-zA-Z]?export[^0-9a-zA-Z]/,'')
            let replView=await this.rref.replView.waitValid();
            await replView.doRunCode(compiledCode);
        }
    }
    cachedSourceRoot:null|string=null;
    async getypescriptFileModuleName(filename:string){
        if(this.cachedSourceRoot==null){
            this.cachedSourceRoot=(await (await workerSideFuture.get()).getServerPxseedRootPath())+'/source'
        }
        let sourceRoot=this.cachedSourceRoot;
        let modName=filename.replace(/.tsx?$/,'').substring(sourceRoot.length+1).replace(/\\/g,'/');
        return modName
    }
    async handleRunFileRequest(){
        let vscodeapi=await vscodeapiFuture.get();
        await vscodeapi.saveAll();
        let editingFile=await vscodeapi!.getEditingFile();
        if(editingFile!=undefined){
            let {sourceRoot,outputRoot,pkgName}=await (await packageMiscFuture.get()).buildPackageContainFile(editingFile.fileName);
            if(this.state.remoteFileSystem!=null){
                await this.crossFsCopy(this.localDiskFileSystem!,this.state.remoteFileSystem,outputRoot+'/'+pkgName,this.remoteWwwRoot+'/'+pkgName);
            }
            if(/.tsx?$/.test(editingFile.fileName)){
                let modName=editingFile.fileName.replace(/.tsx?$/,'').substring(sourceRoot.length+1).replace(/\\/g,'/');
                if(this.state.codeContext!=undefined){
                    let replView=await this.rref.replView.waitValid();
                    await replView.doRunCode(`reloadModule('${modName}');`);
                }
            }
        }
    }
    async componentDidMount(){
        if(!this.inited){
            this.inited=true;
            let config=await GetPersistentConfig(__name__) as persistentConfig;
            if(config.lastChooseRpcName==undefined){
                config.lastChooseRpcName=ServerHostWorker1RpcName;
            }
            this.setState({rpcName:config.lastChooseRpcName,runMode:config.runMode??'file',autoBuild:config.autoBuild??'none'});
            let rpc=await getPersistentRegistered(config.lastChooseRpcName);
            if(rpc==undefined){
                this.setState({error:`${ServerHostWorker1RpcName} connect failed`});
            }else{
                try{
                    let codeContext=new RemoteRunCodeContext(await rpc.ensureConnected());
                    this.setState({codeContext,rpcName:config.lastChooseRpcName});
                }catch(e:any){
                    this.setState({error:e.toString()});
                }
            }
            this.localDiskFileSystem=await getSimpleFileSystemFromPxprpc(await (await getPersistentRegistered(ServerHostWorker1RpcName))!.ensureConnected());
            await this.localDiskFileSystem?.ensureInited();
            let vscodeapi=await vscodeapiFuture.get();
            await vscodeapi!.registerKeyboardShortcut('ctrl+enter');
            this.vscodeEventLoop()
            let replView=await this.rref.replView.waitValid();
            await replView.doRunCode(`//Current choosed rpc name:${config.lastChooseRpcName}\n`+this.codeContextInitCode1);
        }
    }
    protected codeContextInitCode1=`import {requirejs} from 'partic2/jsutils1/base'
async function reloadModule(modName){
    requirejs.undef(modName);
    for(let mod of Object.keys(await requirejs.getFailed())){requirejs.undef(mod);}
    let replacing=await import(modName);
    replacing._ENV=_ENV
    return await replacing.main?.();
}`
    async doChooseCodeContext(){
        let choose=await notebooki.openRpcChooser();
        let rpcName=''
        if(choose instanceof ClientInfo){
            rpcName=choose.name;
            let config=await GetPersistentConfig(__name__) as persistentConfig;
            config.lastChooseRpcName=choose.name;
            await SavePersistentConfig(__name__,config);
            this.setState({rpcName});
        }
        if(choose instanceof ClientInfo){
            let code=new RemoteRunCodeContext(await choose.ensureConnected())
            await new Promise<void>((resolve=>this.setState({codeContext:code},resolve)));
            let replView=await this.rref.replView.waitValid();
            await replView.doRunCode(`//Current choosed rpc name:${rpcName}\n`+this.codeContextInitCode1);
        }
    }
    async doConfig2(){
        let value={...this.state};
        let prompt1=await prompt(<SimpleReactForm1 value={value} onChange={newVal=>value=newVal}>{form=><div>
            <div>RunMode:<select ref={form.getRefForInput('runMode')}>
                <option value={'file'}>run file</option>
                <option value={'block'}>run block</option>
                </select>
            </div>
            <div>AutoBuild:<select ref={form.getRefForInput('autoBuild')}>
                <option value={'none'}>none</option>
                <option value={'build only'}>build only</option>
                <option value={'build and unload'}>build and unload</option>
                </select>
            </div>
            </div>}</SimpleReactForm1>,'config');
        let answer=await prompt1 .response.get();
        prompt1.close();
        if(answer=='ok'){
            this.setState(value);
            let config=await GetPersistentConfig(__name__) as persistentConfig;
            config.runMode=value.runMode;
            config.autoBuild=value.autoBuild;
            await SavePersistentConfig(__name__,config);
        }
    }
    async doClearCells(){
        let replView=await this.rref.replView.waitValid();
        let cellList=await replView.reactList.waitValid();
        let t1=cellList.list;
        for(let t2 of [...t1]){
            await cellList.deleteCell(t2.key);
        }
        cellList.newCell('');
    }
    async doRestartCodeContext(){
        let replView=await this.rref.replView.waitValid();
        replView.doRunCode(`globalThis.close()`);
        let rpcName=this.state.rpcName;
        if(rpcName!=undefined && rpcName!=''){
            let clientInfo=await getPersistentRegistered(rpcName);
            await clientInfo!.disconnect();
            await sleep(1000);
            let code=new RemoteRunCodeContext(await (await getPersistentRegistered(rpcName))!.ensureConnected());
            await new Promise<void>((resolve=>this.setState({codeContext:code},resolve)));
            await replView.doRunCode(`//Current choosed rpc name:${rpcName}\n`+this.codeContextInitCode1);
        }
    }
    rref={
        replView:new ReactRefEx<InstanceType<typeof RunCodeReplView>>()
    }
    render(props?: Readonly<React.Attributes & { children?: React.ComponentChildren; ref?: React.Ref<any> | undefined }> | undefined, state?: Readonly<{}> | undefined, context?: any): React.ComponentChild {
        if(this.state.codeContext==undefined){
            return <div>No Code context:{this.state.error}
            <a href="javascript:;" onClick={()=>this.doChooseCodeContext()}>Choose CodeContext</a>
            </div>
        }else{
            return <div style={{height:'100%',width:'100%',display:'flex',flexDirection:'column'}}>
                <div className={css.flexRow}>
                    <a href="javascript:;" onClick={()=>this.doChooseCodeContext()} style={{flexGrow:'1'}}>Choose CodeContext</a>
                    <a href="javascript:;" onClick={()=>this.doConfig2()} style={{flexGrow:'1'}}>Config</a>
                    <a href="javascript:;" onClick={()=>this.doClearCells()} style={{flexGrow:'1'}}>Clear Cells</a>
                    <a href="javascript:;" onClick={()=>this.doRestartCodeContext()} style={{flexGrow:'1'}}>Restart CodeContext</a>
                </div>
                {this.state.error}
                <div style={{flexShrink:'2',minHeight:'0px'}}><RunCodeReplView ref={this.rref.replView} codeContext={this.state.codeContext}/></div>
            </div>
        }
    }
    
}
(async ()=>{
    if(GetJsEntry()==__name__){
        DynamicPageCSSManager.PutCss('body',['margin:0px']);
        setBaseWindowView(<MainRunTsModView/>)
    }
})();