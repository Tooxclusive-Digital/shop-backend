// expo-server-sdk ships ESM only, which ts-jest's CommonJS transform cannot
// parse. It reaches unit tests transitively via PushSenderService whenever a
// service that sends push notifications is imported, even though no unit test
// actually delivers a push — those all inject a mocked PushSenderService.
//
// Only the surface PushSenderService touches is stubbed. Any test that needs
// real Expo behaviour should mock PushSenderService itself rather than lean
// on this.
class Expo {
  static isExpoPushToken(token) {
    return typeof token === 'string' && token.startsWith('ExponentPushToken[');
  }
  chunkPushNotifications(messages) {
    return messages.length ? [messages] : [];
  }
  async sendPushNotificationsAsync() {
    throw new Error('expo-server-sdk is stubbed in tests');
  }
}

module.exports = Expo;
module.exports.default = Expo;
module.exports.Expo = Expo;
