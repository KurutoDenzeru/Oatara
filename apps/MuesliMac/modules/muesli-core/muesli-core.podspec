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
  s.source_files = 'macos/**/*.{swift,h,m,mm}'
  s.platforms    = { :osx => '14.0' }
  s.swift_version = '5.0'
  s.dependency 'React-Core'
  s.frameworks = 'AVFoundation', 'CoreMedia', 'ScreenCaptureKit'
  # Static sherpa-onnx build, created by scripts/fetch-sherpa.sh. The include and
  # lib directories are symlinks to third_party/sherpa-onnx, which stays outside
  # the pod so its C++ headers never enter the module map.
  s.preserve_paths = 'third_party/include/**/*', 'third_party/lib/**/*'
  s.vendored_libraries = Dir.chdir(__dir__) { Dir['third_party/lib/*.a'] }
  s.libraries = 'c++'
  # CocoaPods does not link vendored_libraries for development pods, so the
  # static archives are named in OTHER_LDFLAGS directly.
  libs = Dir.chdir(__dir__) { Dir['third_party/lib/*.a'] }.map { |p| "\"#{p}\"" }.join(' ')
  s.pod_target_xcconfig = {
    'HEADER_SEARCH_PATHS' => '"$(PODS_TARGET_SRCROOT)/third_party/include"',
    'LIBRARY_SEARCH_PATHS' => '"$(PODS_TARGET_SRCROOT)/third_party/lib"',
    'OTHER_LDFLAGS' => "$(inherited) #{libs}",
    'CLANG_CXX_LANGUAGE_STANDARD' => 'c++17',
  }
end
