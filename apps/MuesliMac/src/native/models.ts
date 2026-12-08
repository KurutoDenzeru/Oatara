import { NativeModules } from "react-native"

import { models, type Family, type ModelInfo } from "./registry"

type InstalledModel = {
  id: string
  installed: boolean
  diskBytes: number
}

type ModelsModule = {
  diarizationInstalled(): Promise<boolean>
  installDiarizationModels(): Promise<boolean>
  installedModels(): Promise<InstalledModel[]>
  installModel(archiveUrl: string, id: string): Promise<boolean>
}

const native = NativeModules.MuesliModels as ModelsModule | undefined

export const modelsAvailable = Boolean(native)

const unavailable = () =>
  Promise.reject(new Error("MuesliModels is not linked"))

export const modelStore: ModelsModule = native ?? {
  diarizationInstalled: unavailable,
  installDiarizationModels: unavailable,
  installedModels: unavailable,
  installModel: unavailable,
}

export type ModelStatus = ModelInfo & {
  installed: boolean
  diskBytes: number
}

/** Every model with whether it is installed and how much disk it uses. */
export async function modelStatus(): Promise<ModelStatus[]> {
  let installed: InstalledModel[] = []
  try {
    installed = await modelStore.installedModels()
  } catch {
    installed = []
  }
  return models().map((model) => {
    const found = installed.find((entry) => entry.id === model.id)
    return {
      ...model,
      installed: found !== undefined,
      diskBytes: found?.diskBytes ?? 0,
    }
  })
}

/** Downloads one model and unpacks it. */
export async function installModel(family: Family): Promise<void> {
  const model = models().find((entry) => entry.family === family)
  if (model === undefined) {
    throw new Error(`Unknown model family ${family}`)
  }
  await modelStore.installModel(model.archiveUrl, model.id)
}
