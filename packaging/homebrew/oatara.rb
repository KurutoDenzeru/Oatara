cask "oatara" do
  version "0.2.1"
  sha256 :no_check

  url "https://github.com/KurutoDenzeru/Oatara/releases/download/v#{version}/Oatara-v#{version}-macos-arm64.dmg"
  name "Oatara"
  desc "Local-first meeting notes and dictation"
  homepage "https://github.com/KurutoDenzeru/Oatara"

  app "oatara.app"
end
