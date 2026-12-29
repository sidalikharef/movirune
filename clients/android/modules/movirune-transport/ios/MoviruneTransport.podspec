Pod::Spec.new do |s|
  s.name = 'MoviruneTransport'
  s.version = '0.1.0'
  s.summary = 'Embedded, loopback-only verified MP4 and peer diagnostic'
  s.description = 'Native Rust transport linked into the existing Expo application.'
  s.license = { :type => 'GPL-3.0-or-later' }
  s.author = 'Movirune contributors'
  s.homepage = 'https://github.com/sidalikharef/movirune'
  s.source = { :git => 'https://github.com/sidalikharef/movirune.git' }
  s.platform = :ios, '16.4'
  s.swift_version = '5.9'
  s.static_framework = true
  s.source_files = 'MoviruneTransportModule.swift', 'VerifiedMP4Loader.swift', 'IOSProviderPlayer.swift'
  s.vendored_frameworks = 'MovirunePeerCore.xcframework'
  s.frameworks = 'Security', 'SystemConfiguration', 'AVFoundation', 'AVKit'
  s.libraries = 'c++', 'resolv'
  s.dependency 'ExpoModulesCore'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
