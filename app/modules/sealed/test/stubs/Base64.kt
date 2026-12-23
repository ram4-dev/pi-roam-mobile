package android.util

/** Android's Base64 for the two flags `Seal.kt` uses, on the JVM's own. */
object Base64 {
  const val DEFAULT = 0
  const val NO_WRAP = 2

  @JvmStatic
  fun decode(text: String, flags: Int): ByteArray {
    require(flags == DEFAULT)
    // MIME's decoder skips line breaks, as Android's does.
    return java.util.Base64.getMimeDecoder().decode(text)
  }

  @JvmStatic
  fun encodeToString(bytes: ByteArray, flags: Int): String {
    require(flags == NO_WRAP)
    return java.util.Base64.getEncoder().encodeToString(bytes)
  }
}
