import {DataTexture,RGBAFormat} from 'three'
import {extractLightProbe} from './hdr-light-probe.js'

self.onmessage=({data})=>{
  const texture=new DataTexture(data.pixels,data.width,data.height,RGBAFormat,data.textureType)
  texture.flipY=data.flipY
  try{postMessage({probe:extractLightProbe(texture)})}
  catch(error){postMessage({error:error?.message??String(error)})}
  finally{texture.dispose()}
}
