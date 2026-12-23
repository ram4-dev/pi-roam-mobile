package dev.ram4.piroam.sealed

import android.content.Context
import java.util.Base64

/**
 * A phone for `seal.test.ts`, one answer per line of stdin: `new` starts a new installation and answers its public key;
 * `open <sealed>` answers `ok <text in base64>` or `error <exception>`.
 */
fun main() {
  var context = Context()
  for (line in generateSequence(::readLine)) {
    val answer = if (line == "new") {
      context = Context()
      Seal(context).publicKey()
    } else {
      try {
        // A new one each time, as the service does: the key has to come from the preferences.
        val text = Seal(context).open(line.removePrefix("open "))
        "ok " + Base64.getEncoder().encodeToString(text.toByteArray(Charsets.UTF_8))
      } catch (error: Exception) {
        "error " + error.javaClass.simpleName
      }
    }
    println(answer)
  }
}
