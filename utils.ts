import {buildTjs} from 'partic2/tjshelper/tjsbuilder'
import { PxprpcIoFromTjsStream } from 'partic2/tjshelper/tjsutil';
import { Singleton } from 'partic2/CodeRunner/jsutils2';
import { importRemoteModule } from 'partic2/pxprpcClient/registry';
import { Client } from 'pxprpc/base';
import { RpcExtendClient1 } from 'pxprpc/extend';

export type VscodeApi = typeof import('./vscodeapi');

export interface VscodeConnectionInitContext{
    vscodeapi:VscodeApi,
    reconnect?:boolean
}

let extensionHost='127.0.0.1';
let extensionPort=2131;

export function setVscodeExtensionEndpoint(host?:string,port?:number){
    if(typeof host==='string'&&host!==''){
        extensionHost=host;
    }
    if(typeof port==='number'&&isFinite(port)&&port>0){
        extensionPort=port;
    }
    vscodeExtensionRpc.reset();
}

export let vscodeExtensionRpc=new Singleton(async ()=>{
    return await connectToLocalVscodeExtension()
})

export let vscodeapiFuture=new Singleton(async ()=>{
    return await importRemoteModule(vscodeExtensionRpc,'partic2/pxseedbridge4vscode/vscodeapi') as VscodeApi;
})

export async function getVscodeApi(){
    return await vscodeapiFuture.get();
}

export function resetVscodeConnection(){
    vscodeapiFuture.reset();
    vscodeExtensionRpc.reset();
}

async function connectToLocalVscodeExtension(){
    let tjs1=await buildTjs();
    let conn=await tjs1.connect('tcp',extensionHost,extensionPort) as tjs.Connection;
    let rpc=await new RpcExtendClient1(new Client(new PxprpcIoFromTjsStream(conn,conn,conn))).init();
    return rpc;
}
