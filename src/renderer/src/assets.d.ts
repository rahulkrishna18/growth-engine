// Vite: importing an image gives its URL.
declare module '*.png' {
  const url: string
  export default url
}
