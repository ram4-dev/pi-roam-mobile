package dev.ram4.piroam.sealed

import android.os.Bundle
import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

/**
 * Opens a sealed notification and hands it to expo-notifications as if it had come readable, so showing it, a tap and
 * the app in front work as for any other. It runs without the app's JavaScript, also when the app is closed.
 */
class SealedMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val sealed = try {
      remoteMessage.data["body"]?.let { JSONObject(it).optString("sealed") }.orEmpty()
    } catch (_: Exception) {
      ""
    }
    super.onMessageReceived(if (sealed.isEmpty()) remoteMessage else opened(remoteMessage, sealed))
  }

  private fun opened(remoteMessage: RemoteMessage, sealed: String): RemoteMessage {
    // The message's own extras: its id, priority and time stay.
    val extras = Bundle(remoteMessage.toIntent().extras ?: Bundle())
    try {
      val shown = JSONObject(Seal(applicationContext).open(sealed))
      extras.putString("title", shown.getString("title"))
      extras.putString("message", shown.getString("text"))
      extras.putString("subtitle", shown.getString("state"))
      extras.putString("tag", shown.getString("group"))
      extras.putString("body", JSONObject().put("session", shown.getString("session")).toString())
    } catch (error: Exception) {
      // Sealed for a key this installation no longer has. Something did happen, so it is said; the reason holds nothing
      // of the message.
      Log.w("PiRoamSealed", "a notification could not be opened: ${error.javaClass.simpleName}")
      extras.putString("title", "Pi")
      extras.putString("message", "Un agente tiene novedades")
      extras.putString("body", "{}")
    }
    extras.putString("channelId", "sessions")
    return RemoteMessage(extras)
  }
}
