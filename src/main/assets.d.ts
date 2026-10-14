// electron-vite: `import file from './x.png?asset'` gives the file's path at runtime.
declare module '*?asset' {
  const path: string
  export default path
}
