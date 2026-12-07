require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name         = 'muesli-core'
  s.version      = package['version']
  s.summary      = package['description']
  s.license      = package['license']
  s.author       = 'Muesli'
  s.homepage     = 'https://github.com/KurutoDenzeru/Muesli'
  s.source       = { :path => '.' }
  s.source_files = 'macos/**/*.{swift,h,m}'
  s.platforms    = { :osx => '14.0' }
  s.swift_version = '5.0'
  s.dependency 'React-Core'
  s.frameworks = 'AVFoundation', 'CoreMedia', 'ScreenCaptureKit'
end
