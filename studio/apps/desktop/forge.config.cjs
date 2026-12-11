const { verifyFFprobe } = require('../../scripts/verify-ffprobe.cjs')

const macCredentials = process.env.STUDIO_MAC_APPLE_ID && process.env.STUDIO_MAC_APP_PASSWORD && process.env.STUDIO_MAC_TEAM_ID
const ffprobeResource = process.env.STUDIO_FFPROBE_RESOURCE_DIR
module.exports = {
  packagerConfig: { name: 'Продакшн Студио', executableName: 'prodakshn-studio',
    appBundleId: 'studio.prodakshn.desktop', asar: true,
    ignore: [/^\/out$/, /^\/forge.config.cjs$/],
    ...(ffprobeResource ? { extraResource: [ffprobeResource] } : {}),
    afterCopy: [(_path, _version, platform, arch, done) => {
      try {
        verifyFFprobe(ffprobeResource, platform, arch)
      } catch (error) {
        done(error)
        return
      }
      done()
    }],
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
