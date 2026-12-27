export type Reading = {
  roomLocation:string,temperatureC:number|null,humidityRh:number|null,co2Ppm:number|null,lux:number|null,
  temperatureStatus:string,humidityStatus:string,co2Status:string,luxStatus:string,metadataJson:string
}
export const measures = [
  ['temperature','Temperature','°C','temperatureC'],['humidity','Humidity','% RH','humidityRh'],
  ['co2','CO₂','ppm','co2Ppm'],['lux','Light','lx','lux'],
] as const
export function derive(room:Reading) {
  const {temperatureC:t,humidityRh:h}=room
  if (t===null || h===null || h<=0 || h>100 || t<=-243.12) return []
  const gamma = (17.62*t)/(243.12+t)
  const saturation = 6.112*Math.exp(gamma)
  const partial = saturation*h/100
  const log = Math.log(h/100)+gamma
  return [
    ['VPD', ((saturation-partial)/10).toFixed(2)+' kPa'],
    ['Dew point', (243.12*log/(17.62-log)).toFixed(1)+' °C'],
    ['Absolute humidity', (216.7*partial/(273.15+t)).toFixed(1)+' g/m³'],
  ]
}

export function metadata(room:Reading): Record<string,{entityId:string,capturedAt:string}> {
  try { return JSON.parse(room.metadataJson) || {} } catch { return {} }
}
export function stale(iso:string|undefined) {
  return !!iso && Date.now()-Date.parse(iso)>30*60*1000
}
export function valueText(value:number|null,unit:string) {
  return value===null?'—':value.toLocaleString('en-GB',{maximumFractionDigits:2})+' '+unit
}
