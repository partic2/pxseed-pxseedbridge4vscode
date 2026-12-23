import * as React from 'preact'
import { openNewWindow } from 'partic2/pComponentUi/workspace'
import { BuildUrlFromJsEntryModule } from 'partic2/jsutils1/webutils';
import { vscodeExtensionRpc } from './utils';
import { importRemoteModule } from 'partic2/pxprpcClient/pxseedremotefuncs';

const INLINE_RUN_ENABLED_KEY='pxseedbridge4vscode.inlineRun.enabled';
const VSCODE_COMMAND_KEY='pxseedbridge4vscode.inlineRun.vscodeCommand';
const DEFAULT_VSCODE_COMMAND='code';

async function openNotebookWebuiInVscode(){
    let vscodeapi=await importRemoteModule(vscodeExtensionRpc,'partic2/pxseedbridge4vscode/vscodeapi') as typeof import('./vscodeapi');
    let url1=BuildUrlFromJsEntryModule('pxseedServer2023/webentry','__redirectjsentry=partic2%2fpxseedbridge4vscode%2fpxseednotebook');
    await vscodeapi.openSimpleWebview(globalThis.window.location.origin+url1,'Notebook');
}

async function openNotebookWebuiInBrowser(){
    let url1=BuildUrlFromJsEntryModule('partic2/pxseedbridge4vscode/pxseednotebook');
    globalThis.window.open(url1,'_blank');
}

async function probeVscodeService(initFeatures:boolean){
    try{
        let mod=await import('partic2/pxseedbridge4vscode/vscodeConnection');
        return await mod.probeVscodeService(initFeatures);
    }catch(err){
        console.warn('[pxseedbridge4vscode] probe vscode service failed:',err);
        return false;
    }
}

async function disableVscodeFeatures(){
    try{
        let mod=await import('partic2/pxseedbridge4vscode/vscodeConnection');
        await mod.disableVscodeFeatures();
    }catch(err){}
}

interface InlineRunToggleState{
    enabled:boolean,
    vscodeCommand:string,
    statusText:string,
    busy:boolean,
    connected:boolean|null
}

class InlineRunToggle extends React.Component<{}, InlineRunToggleState> {
    disposed=false;
    constructor(props:{}){
        super(props);
        let enabled=false;
        let vscodeCommand=DEFAULT_VSCODE_COMMAND;
        try{
            enabled=globalThis.localStorage?.getItem(INLINE_RUN_ENABLED_KEY)==='true';
            let savedCommand=globalThis.localStorage?.getItem(VSCODE_COMMAND_KEY);
            if(typeof savedCommand==='string'&&savedCommand.trim()!==''){
                vscodeCommand=savedCommand;
            }
        }catch(err){}
        this.state={enabled,vscodeCommand,statusText:'',busy:false,connected:null};
    }
    componentDidMount(){
        this.disposed=false;
        this.setState({statusText:'正在探测 VS Code 插件服务...'});
        probeVscodeService(this.state.enabled).then((ok)=>{
            if(this.disposed)return;
            this.setState({
                connected:ok,
                statusText:ok
                    ?(this.state.enabled?'已连接到 VS Code 插件服务并完成初始化':'VS Code 插件服务已连接')
                    :'未检测到 VS Code 插件服务，请点击“启动 VS Code 并连接”'
            });
        });
    }
    componentWillUnmount(){
        this.disposed=true;
    }
    launchVscode=async ()=>{
        let command=this.state.vscodeCommand.trim();
        if(command===''){
            this.setState({statusText:'请先设置 VS Code 启动命令'});
            return;
        }
        try{
            globalThis.localStorage?.setItem(VSCODE_COMMAND_KEY,this.state.vscodeCommand);
        }catch(err){}
        this.setState({busy:true,statusText:'正在启动 VS Code...'});
        try{
            let mod=await import('partic2/pxseedbridge4vscode/vscodeConnection');
            await mod.launchVscodeAndInit({
                command,
                timeoutMs:30000,
                onProgress:(elapsedMs:number,attempt:number)=>{
                    if(this.disposed)return;
                    let seconds=Math.min(30,Math.floor(elapsedMs/1000));
                    this.setState({
                        statusText:`正在检测 VS Code 插件服务... 已等待 ${seconds}s / 30s (第 ${attempt} 次检测)`
                    });
                }
            });
            if(!this.disposed){
                this.setState({busy:false,connected:true,statusText:'已连接 VS Code 插件服务并完成初始化'});
            }
        }catch(err:any){
            if(!this.disposed){
                this.setState({
                    busy:false,
                    connected:false,
                    statusText:'连接失败: '+(err?.message??String(err))
                });
            }
        }
    };
    onToggle=async ()=>{
        let next=!this.state.enabled;
        this.setState({enabled:next});
        try{
            globalThis.localStorage?.setItem(INLINE_RUN_ENABLED_KEY,next?'true':'false');
        }catch(err){}
        if(next){
            await this.launchVscode();
        }else{
            if(!this.disposed){
                this.setState({busy:false,connected:false,statusText:'已关闭'});
            }
            await disableVscodeFeatures();
        }
    };
    onProbeClick=async ()=>{
        this.setState({statusText:'正在探测 VS Code 插件服务...'});
        let ok=await probeVscodeService(this.state.enabled);
        if(this.disposed)return;
        this.setState({
            connected:ok,
            statusText:ok
                ?(this.state.enabled?'已连接到 VS Code 插件服务并完成初始化':'VS Code 插件服务已连接')
                :'未检测到 VS Code 插件服务'
        });
    };
    onLaunchClick=async ()=>{
        if(!this.state.enabled){
            this.setState({enabled:true});
            try{
                globalThis.localStorage?.setItem(INLINE_RUN_ENABLED_KEY,'true');
            }catch(err){}
        }
        await this.launchVscode();
    };
    onCommandChange=(ev:any)=>{
        let value=String(ev?.target?.value??'');
        this.setState({vscodeCommand:value});
        try{
            globalThis.localStorage?.setItem(VSCODE_COMMAND_KEY,value);
        }catch(err){}
    };
    render(){
        return <div>
            <div>
                <label style={{cursor:'pointer'}}>
                    <input type="checkbox" checked={this.state.enabled} onChange={this.onToggle}/>
                    {' Enable Inline Run in VSCode (Ctrl+Enter)'}
                </label>
            </div>
            <div style={{marginTop:'6px'}}>
                <label>
                    {'VS Code 启动命令: '}
                    <input type="text" value={this.state.vscodeCommand} onChange={this.onCommandChange}
                        style={{width:'360px'}} placeholder="code"/>
                </label>
                <button onClick={this.onLaunchClick} disabled={this.state.busy} style={{marginLeft:'6px'}}>
                    启动 VS Code 并连接
                </button>
                <button onClick={this.onProbeClick} disabled={this.state.busy} style={{marginLeft:'6px'}}>
                    探测连接
                </button>
            </div>
            <div style={{marginTop:'4px'}}>
                {'VS Code 服务状态: '}
                <span style={{color:this.state.connected===null?'inherit':(this.state.connected?'green':'red')}}>
                    {this.state.connected===null?'未检测':(this.state.connected?'已连接':'未连接')}
                </span>
            </div>
            {this.state.statusText!==''?<div style={{marginTop:'4px',fontSize:'12px'}}>{this.state.statusText}</div>:null}
        </div>;
    }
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
        <InlineRunToggle/>
        </div>);
    }
}
