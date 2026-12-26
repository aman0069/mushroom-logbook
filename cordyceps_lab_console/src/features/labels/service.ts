import QRCode from 'qrcode'
import JsBarcode from 'jsbarcode'
import { request } from '../../api'
import { findLegacyLabel } from '../activities/legacy'

export type Label={code:string,token:string,barcode?:string}
type Scan =
  | {kind:'batch',record:{id:string,batchCode:string}}
  | {kind:'jar',record:{id:string,jarCode:string,batch:{id:string}}}
  | {kind:'flask',record:{id:string,flaskCode:string}}
  | {kind:'equipment',equipment:{id:string,name:string}}
  | {kind:'dish',activity:{id:string,type:string}}
  | {kind:'legacy',record:{code:string}}

export async function lookup(input:string) {
  let token=input.trim()
  try {
    const url=new URL(token,window.location.href)
    if(url.pathname.endsWith('/lab-scan') && url.searchParams.has('t')) token=url.searchParams.get('t')!.trim()
  } catch { /* raw label value */ }
  if(!token) throw Error('Enter a label value.')
  let result:Scan
  try {result=await request<Scan>('lab-scan?t='+encodeURIComponent(token))}
  catch(error) {
    const code=await findLegacyLabel(token)
    if (code) return {code,kind:'Browser worksheet',href:'#migration'}
    throw error
  }
  const {kind}=result
  switch(kind) {
    case 'batch':return {kind,code:result.record.batchCode,href:'#batch/'+result.record.id}
    case 'jar':return {kind,code:result.record.jarCode,href:'#activities?jarId='+result.record.id,log:'#log?batchId='+result.record.batch.id+'&jarId='+result.record.id,batch:result.record.batch.id}
    case 'flask':return {kind,code:result.record.flaskCode,href:'#activities?flaskId='+result.record.id,log:'#log?flaskId='+result.record.id}
    case 'dish':return {kind,code:result.activity.type,href:'#activity/'+result.activity.id}
    case 'equipment':return {kind,code:result.equipment.name,href:'#equipment/'+result.equipment.id}
    case 'legacy':return {kind,code:result.record.code,href:'#migration'}
  }
}

// Ingress paths can be temporary and contain session credentials. New QR
// payloads carry only stable identifiers accepted by the local lookup.
export async function renderLabel(label:Label) {
  const qr=await QRCode.toDataURL(label.token,{width:300,margin:4,errorCorrectionLevel:'M'})
  let barcode=''
  if(label.barcode && /^[ -~]+$/.test(label.barcode)) {
    const canvas=document.createElement('canvas')
    JsBarcode(canvas,label.barcode,{format:'CODE128',displayValue:false,width:3,height:90,margin:4})
    barcode=canvas.toDataURL()
  }
  return {...label,qr,barcode}
}
