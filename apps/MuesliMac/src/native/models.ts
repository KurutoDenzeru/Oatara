import { NativeModules } from "react-native"

type ModelsModule = {
  diarizationInstalled(): Promise<boolean>
  installDiarizationModels(): Promise<boolean>
}

const native = NativeModules.MuesliModels as ModelsModule | undefined

export const modelsAvailable = Boolean(native)

const unavailable = () => Promise.reject(new Error("MuesliModels is not linked"))

export const models: ModelsModule = native ?? {
  diarizationInstalled: unavailable,
  installDiarizationModels: unavailable,
}
