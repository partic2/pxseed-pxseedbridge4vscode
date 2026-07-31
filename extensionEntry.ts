

//To init environment
import {__inited__ as nodeenvinited} from 'partic2/nodehelper/env'
import { defaultFuncMap, RpcExtendServer1, RpcExtendServerCallable } from 'pxprpc/extend';
import { Server } from 'pxprpc/base';
import type {} from 'partic2/tjshelper/txikijs'
import { buildTjs } from 'partic2/tjshelper/tjsbuilder'
import type * as vscodeNamespace from 'vscode'
import { GetPersistentConfig, getWWWRoot } from 'partic2/jsutils1/webutils';
import { requirejs } from 'partic2/jsutils1/base';
import { PxprpcIoFromTjsStream } from 'partic2/tjshelper/tjsutil';


interface CustomCommandArgs{
	command?:string
}

declare let __pxseedbridge4vscode:{vscode:typeof vscodeNamespace,onCustomCommand:(args?:CustomCommandArgs)=>void};

export let onCustomCommand=new Map<string,(args?:CustomCommandArgs)=>void>();

console.info('[pxseed on vscode]pxseed on vscode extension host start.');

let __name__=requirejs.getLocalRequireModule(require)

export let vscode=__pxseedbridge4vscode.vscode;


let config:{serverConfig?:{port?:number,host?:string,path?:string}}={};

export let pxprpcTcpServer:tjs.Listener|null=null;

export async function init(){
    await nodeenvinited;
    let {dbFileDir}=await import('partic2/nodehelper/kvdb');
    let sep=getWWWRoot().includes('\\')?'\\':'/';
    dbFileDir.set((getWWWRoot()+'/'+__name__+'/kvdb').split(/[\\\/]/).join(sep));
    await import('partic2/pxprpcClient/pxseedremotefuncs');
    __pxseedbridge4vscode.onCustomCommand=(args)=>{
        let command=args?.command;
        if(command!=undefined && onCustomCommand.has(command)){
            onCustomCommand.get(command)!(args);
        }
    }
    try{
        config=await GetPersistentConfig(__name__)
        if(config.serverConfig==undefined){
            config.serverConfig={host:'127.0.0.1',port:2131}
        }
        let tjs=await buildTjs();
        pxprpcTcpServer=await tjs.listen('tcp',config.serverConfig.host??'127.0.0.1',config.serverConfig.port??2131) as tjs.Listener;
        (async ()=>{
            try{
                while(true){
                    let t1=await pxprpcTcpServer.accept();
                    new RpcExtendServer1(new Server(new PxprpcIoFromTjsStream(t1,t1,t1))).serve();
                }                
            }catch(err:any){
                __pxseedbridge4vscode.vscode!.window.showErrorMessage('PXSEED server error.'+err.toString())
            }
        })();
        __pxseedbridge4vscode.vscode!.window.showInformationMessage('PXSEED server listen on :'+config.serverConfig.port);
    }catch(err:any){
        __pxseedbridge4vscode.vscode!.window.showErrorMessage('PXSEED server start failed.'+err.toString());
    }
};

export let __inited__=init();
