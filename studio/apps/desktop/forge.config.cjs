const { existsSync } = require('node:fs')
const { basename, isAbsolute, join } = require('node:path')

const macCredentials = process.env.STUDIO_MAC_APPLE_ID && process.env.STUDIO_MAC_APP_PASSWORD && process.env.STUDIO_MAC_TEAM_ID
const ffprobeResource = process.env.STUDIO_FFPROBE_RESOURCE_DIR
if (ffprobeResource && (!isAbsolute(ffprobeResource) || basename(ffprobeResource) !== 'ffprobe' ||
    !existsSync(join(ffprobeResource, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe')))) {
  throw new Error('STUDIO_FFPROBE_RESOURCE_DIR must name an absolute ffprobe directory with the target executable.')
}
module.exports = {
  packagerConfig: { name: 'Продакшн Студио', executableName: 'prodakshn-studio',
    appBundleId: 'studio.prodakshn.desktop', asar: true,
    ignore: [/^\/out$/, /^\/forge.config.cjs$/],
    ...(ffprobeResource ? { extraResource: [ffprobeResource] } : {}),
    afterCopy: [(_path, _version, _platform, _arch, done) => done(ffprobeResource ? undefined :
      new Error('Set STUDIO_FFPROBE_RESOURCE_DIR before packaging Продакшн Студио.'))],
    ...(macCredentials ? { osxSign: {}, osxNotarize: {
      appleId: process.env.STUDIO_MAC_APPLE_ID, appleIdPassword: process.env.STUDIO_MAC_APP_PASSWORD,
      teamId: process.env.STUDIO_MAC_TEAM_ID
    } } : {}) },
  makers: [
    { name: '@electron-forge/maker-dmg', platforms: ['darwin'] },
    { name: '@electron-forge/maker-zip', platforms: ['darwin'] },
    { name: '@electron-forge/maker-squirrel', platforms: ['win32'], config: {
      name: 'prodakshn_studio', authors: 'Продакшн Студио', description: 'Продакшн Студио desktop'
    } }
  ]
}
