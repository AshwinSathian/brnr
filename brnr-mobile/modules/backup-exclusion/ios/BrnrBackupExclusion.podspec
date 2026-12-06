Pod::Spec.new do |s|
  s.name           = 'BrnrBackupExclusion'
  s.version        = '1.0.0'
  s.summary        = 'Excludes BRNR E2EE session files from device backups'
  s.description    = 'Sets isExcludedFromBackup on the directory that holds BRNR session state.'
  s.license        = { :type => 'AGPL-3.0-only' }
  s.author         = 'Ashwin Sathian'
  s.homepage       = 'https://brnr.ashwinsathian.com'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.source_files = "**/*.{h,m,swift}"
end
