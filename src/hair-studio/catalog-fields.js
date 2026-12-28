// The controls for the catalog and the type of styles, for a dialog or a save
// form. They know no storage: the caller writes what read() gives.
import {attr,div,h,row,select} from '../app/ui.js'
import {translate} from '../app/i18n/engine.js'
import {audiences,catalogKey,catalogNames,importedCatalog,ownName} from './catalog.js'

const keep='keep',create='new',named='name:'
// A name of the user is never translated.
const option=([value,label,own])=>own?attr(new Option(label,value),{translate:'no'}):new Option(label,value)

function choice(label,options,value,submit){
  const box=select(label,[],value,()=>{})
  const field=box.querySelector('select')
  field.replaceChildren(...options.map(option))
  field.value=value
  field.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit()}}
  return {box,field}
}

// values holds {catalog, type} of each style concerned. Without type only the
// catalog is asked for. read() gives only what the user changed, '' meaning
// none, or nothing while a new catalog still lacks its name.
export function catalogFields({catalogs,values,type=true,submit}){
  const names=catalogNames([...catalogs,...values.map(value=>value.catalog)])
  // What all styles share, else the choice which leaves each as it is.
  const shared=list=>new Set(list).size>1?keep:list[0]
  const mixed=(value,options)=>value===keep?[[keep,'Keep as is'],...options]:options
  const first={
    catalog:shared(values.map(value=>value.catalog?
      named+names.find(name=>catalogKey(name)===catalogKey(value.catalog)):'')),
    type:shared(values.map(value=>value.type??''))
  }
  const catalog=choice('Catalog',mixed(first.catalog,[['','No catalog'],
    ...names.map(name=>[named+name,name,ownName(name)]),[create,'New catalog…']]),first.catalog,submit)
  const name=attr(h('input','catalog-name'),{'aria-label':'Catalog name',maxlength:64,placeholder:'Catalog name'})
  name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit()}}
  name.hidden=true
  catalog.field.onchange=()=>{
    name.hidden=catalog.field.value!==create
    if(!name.hidden)name.focus()
  }
  const kind=type&&choice('Type',mixed(first.type,[['','Not set'],...audiences]),first.type,submit)
  // One column for the controls of a row, so that they share edges and width.
  const control=(...controls)=>div('catalog-control',...controls)
  function read(){
    const change={},chosen=catalog.field.value
    if(chosen===create){
      const typed=name.value.trim().normalize('NFC')
      if(!typed){name.focus();return}
      // A catalog which there is comes first, then the editor's own one under the
      // name which the screen shows for it.
      change.catalog=names.find(known=>catalogKey(known)===catalogKey(typed))??
        (catalogKey(typed)===catalogKey(translate(importedCatalog))?importedCatalog:catalogNames([typed])[0])
    }else if(chosen!==first.catalog)change.catalog=chosen.slice(named.length)
    if(kind&&kind.field.value!==first.type)change.type=kind.field.value
    return change
  }
  return {element:div('stack catalog-fields',row('Catalog',control(catalog.box,name)),
    ...kind?[row('Type',control(kind.box))]:[]),read}
}
