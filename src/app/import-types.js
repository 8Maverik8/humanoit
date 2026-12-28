// No imports: the start screen reads this, and storage.js would bring the
// character tables with it. A test keeps projectTypes equal to storage.js.
export const projectTypes='.humanoit,.ultrahuman,.forma'
// Files which open a character by themselves, so the Open window takes them.
export const openTypes=projectTypes+',.zip,.json,.dna,.mhpkg'
// The start screen cannot read these as a project: the editor's importer does.
export const needsImporter=name=>/\.(mhpkg|dna)$/i.test(name)
// The menu also takes files which need an open character.
export const importTypes=openTypes+',.body,.face,.bin,.glb,.obj,.hair'
