import {buildTjs} from 'partic2/tjshelper/tjsbuilder'
import { PxprpcIoFromTjsStream } from 'partic2/tjshelper/tjsutil';
import { Singleton } from 'partic2/CodeRunner/jsutils2';
import { Client } from 'pxprpc/base';
import { RpcExtendClient1 } from 'pxprpc/extend';


export let vscodeExtensionRpc=new Singleton(async ()=>{
    return await connectToLocalVscodeExtension()
})

async function connectToLocalVscodeExtension(){
    let tjs1=await buildTjs();
    let conn=await tjs1.connect('tcp','127.0.0.1',2131) as tjs.Connection;
    let rpc=await new RpcExtendClient1(new Client(new PxprpcIoFromTjsStream(conn,conn,conn))).init();
    return rpc;
}