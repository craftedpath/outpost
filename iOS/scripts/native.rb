# Run after Expo prebuild. Targets and sources live outside the generated ios/ directory.
require 'xcodeproj'
Dir.chdir(File.expand_path('../ios', __dir__))
project = Xcodeproj::Project.open('Orbit.xcodeproj')
app = project.targets.find { |t| t.name == 'Orbit' }
group = project.main_group.find_subpath('Phone', true)
group.path = '../native'
def sources(target, group, *names)
  names.each do |name|
    ref = group.files.find { |f| f.path == name } || group.new_file(name)
    target.add_file_references([ref]) unless target.source_build_phase.files_references.include?(ref)
  end
end
sources(app, group, 'Bridge.swift','Bridge.m','Run.swift')
plist = Xcodeproj::Plist
bundle_id = ENV.fetch('ORBIT_IOS_BUNDLE_ID', 'com.orbit.remote').strip
team_id = ENV.fetch('ORBIT_APPLE_TEAM_ID', '').strip
info = plist.read_from_path('Orbit/Info.plist')
# expo.name in app.json names the Xcode project and target, so it stays Orbit. This is the name people see.
info.merge!({'CFBundleDisplayName'=>'Outpost', 'NSPhotoLibraryUsageDescription'=>'Choose a photo to attach to a message.', 'NSFaceIDUsageDescription'=>'Unlock Outpost and confirm changes to Full access.', 'NSSupportsLiveActivities'=>true, 'NSCameraUsageDescription'=>'Scan your pairing code or send a photo to Outpost.', 'NSSpeechRecognitionUsageDescription'=>'Turn your voice into a draft for review.', 'NSMicrophoneUsageDescription'=>'Dictate a message to Outpost.', 'CFBundleVersion'=>'2', 'OrbitKeychainAccessGroup'=>"$(AppIdentifierPrefix)#{bundle_id}.shared"})
plist.write_to_path(info,'Orbit/Info.plist')
shared = {'keychain-access-groups'=>["$(AppIdentifierPrefix)#{bundle_id}","$(AppIdentifierPrefix)#{bundle_id}.shared"]}
plist.write_to_path(shared.merge('aps-environment'=>'development'),'Orbit/Orbit.entitlements')
delegate = 'Orbit/AppDelegate.swift'
code = File.read(delegate)
unless code.include?('OrbitPhone')
  code.sub!('return super.application(application, didFinishLaunchingWithOptions: launchOptions)', "OrbitPhone.prepare()\n    return super.application(application, didFinishLaunchingWithOptions: launchOptions)")
  code.sub!('  // Linking API', <<~SWIFT)
    public override func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
      OrbitPhone.token = token.map { String(format: "%02x", $0) }.joined()
      super.application(application, didRegisterForRemoteNotificationsWithDeviceToken: token)
    }
    // Linking API
  SWIFT
  File.write(delegate,code)
end
embed = app.copy_files_build_phases.find { |p| p.name == 'Embed Phone Extensions' } || app.new_copy_files_build_phase('Embed Phone Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
app.build_phases.move_from(app.build_phases.index(embed),app.build_phases.index(app.resources_build_phase)) if app.build_phases.index(embed)>app.build_phases.index(app.resources_build_phase)
%w[OrbitWidget OrbitShare].each do |name|
  widget = name=='OrbitWidget'
  target = project.targets.find { |t| t.name==name }
  unless target
    target = project.new_target(:app_extension,name,:ios,'17.0')
    app.add_dependency(target)
    embed.add_file_reference(target.product_reference)
  end
  sources(target,group,* (widget ? ['Run.swift','Widget.swift'] : ['Share.swift','Run.swift']))
  ext = widget ? {'NSExtensionPointIdentifier'=>'com.apple.widgetkit-extension'} : {
    'NSExtensionPointIdentifier'=>'com.apple.share-services','NSExtensionPrincipalClass'=>'$(PRODUCT_MODULE_NAME).ShareController',
    'NSExtensionAttributes'=>{'NSExtensionActivationRule'=>{'NSExtensionActivationSupportsImageWithMaxCount'=>1,'NSExtensionActivationSupportsWebURLWithMaxCount'=>1,'NSExtensionActivationSupportsText'=>true}}}
  plist.write_to_path({'CFBundleDisplayName'=>'Outpost','CFBundleExecutable'=>'$(EXECUTABLE_NAME)','CFBundleIdentifier'=>'$(PRODUCT_BUNDLE_IDENTIFIER)','CFBundleName'=>'$(PRODUCT_NAME)','CFBundlePackageType'=>'XPC!','CFBundleShortVersionString'=>'1.0.0','CFBundleVersion'=>'2','OrbitKeychainAccessGroup'=>"$(AppIdentifierPrefix)#{bundle_id}.shared",'NSExtension'=>ext},"#{name}.plist")
  plist.write_to_path({'keychain-access-groups'=>["$(AppIdentifierPrefix)#{bundle_id}.shared"]},"#{name}.entitlements")
  target.build_configurations.each do |c|
    settings = {'PRODUCT_NAME'=>name,'SWIFT_VERSION'=>'5.0','PRODUCT_BUNDLE_IDENTIFIER'=>"#{bundle_id}.#{name}",'INFOPLIST_FILE'=>"#{name}.plist",'CODE_SIGN_ENTITLEMENTS'=>"#{name}.entitlements",'TARGETED_DEVICE_FAMILY'=>'1,2','SKIP_INSTALL'=>'YES','APPLICATION_EXTENSION_API_ONLY'=>'YES','CODE_SIGN_STYLE'=>'Automatic','LD_RUNPATH_SEARCH_PATHS'=>'$(inherited) @executable_path/Frameworks @executable_path/../../Frameworks'}
    settings['DEVELOPMENT_TEAM'] = team_id unless team_id.empty?
    c.build_settings.merge!(settings)
  end
end
# Use automatic signing for fresh checkouts. A locally installed development
# profile also supports command-line builds without an Xcode account.
profile = ENV.fetch('ORBIT_IOS_PROFILE', '').strip
app.build_configurations.each do |c|
  c.build_settings['CODE_SIGN_STYLE'] = profile.empty? ? 'Automatic' : 'Manual'
  if profile.empty?
    c.build_settings.delete('PROVISIONING_PROFILE_SPECIFIER[sdk=iphoneos*]')
    c.build_settings.delete('CODE_SIGN_IDENTITY[sdk=iphoneos*]')
  else
    c.build_settings['PROVISIONING_PROFILE_SPECIFIER[sdk=iphoneos*]'] = profile
    c.build_settings['CODE_SIGN_IDENTITY[sdk=iphoneos*]'] = 'Apple Development'
  end
end
project.save
