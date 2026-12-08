import { NativeModules } from "react-native"

export type BackupFolder = {
  id: string
  label: string
  path: string
  available: boolean
}

export type BackupResult = {
  destination: string
  location: string
  bytes: number
  createdAt: string
}

export type RestoreOutcome = {
  imported: number
  skipped: number
  importedIds: string[]
}

export type BackupOptions = {
  folder?: string
  webdavUrl?: string
  webdavPath?: string
  webdavUsername?: string
  webdavPassword?: string
  s3Bucket?: string
  s3Prefix?: string
  s3Region?: string
  s3AccessKey?: string
  s3Secret?: string
  s3Endpoint?: string
  githubOwner?: string
  githubRepo?: string
  githubBranch?: string
  githubPath?: string
  githubToken?: string
}

export type BackupArchive = {
  path: string
  name: string
  bytes: number
  createdAt: string
}

type BackupModule = {
  createArchive(includeAudio: boolean): Promise<BackupArchive>
  restoreArchive(path: string): Promise<RestoreOutcome>
  storageFolders(): Promise<BackupFolder[]>
  upload(
    path: string,
    destination: string,
    options: BackupOptions
  ): Promise<BackupResult>
}

const native = NativeModules.MuesliBackup as BackupModule | undefined

export const backupAvailable = Boolean(native)

const unavailable = () =>
  Promise.reject(new Error("MuesliBackup is not linked"))

export const backup: BackupModule = native ?? {
  createArchive: unavailable,
  restoreArchive: unavailable,
  storageFolders: unavailable,
  upload: unavailable,
}
