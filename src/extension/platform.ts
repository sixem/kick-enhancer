// Vite resolves the userscript imports here only for the isolated add-on.
type LocalStorageArea = {
  get(key: string): Promise<Record<string, unknown>>
  set(values: Record<string, string>): Promise<void>
}
type ExtensionApi = { storage: { local: LocalStorageArea } }
declare const browser: ExtensionApi | undefined
declare const chrome: ExtensionApi

const storage = (typeof browser === 'undefined' ? chrome : browser).storage
  .local
export const unsafeWindow = window
export const GM = {
  async getValue(key: string, fallback: string) {
    const value = (await storage.get(key))[key]
    return typeof value === 'string' ? value : fallback
  },
  setValue(key: string, value: string) {
    return storage.set({ [key]: value })
  },
}
