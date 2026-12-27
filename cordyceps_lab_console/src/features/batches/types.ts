export type Batch = {
  id:string, batchCode:string, dateCreated:string, currentLocation:string|null, currentStage:string,
  rack:string|null, shelf:string|null, strain:string, notes:string|null, version:number, jarCount:number,
  status:string, qrToken:string, barcodeValue:string
}
export type Jar = {id:string,jarCode:string,qrToken:string,currentLocation:string|null,currentStage:string}
export type BatchDetail=Batch & {jars:Jar[]}
export type Flask={id:string,flaskCode:string,capacityMl:number,status:string}
