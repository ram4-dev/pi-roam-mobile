package dev.ram4.piroam.sealed

import android.content.Context
import android.util.Base64
import java.math.BigInteger
import java.security.AlgorithmParameters
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECParameterSpec
import java.security.spec.ECPoint
import java.security.spec.ECPublicKeySpec
import java.security.spec.PKCS8EncodedKeySpec
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.Mac
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Opens what the Pi sealed for this phone (`plugin/seal.ts`): ECDH on P-256 with the message's fresh key, HKDF-SHA256,
 * AES-256-GCM. The private key stays in the app's private preferences, which no backup takes.
 */
internal class Seal(context: Context) {
  private val kept = context.getSharedPreferences("pi-roam-sealed", Context.MODE_PRIVATE)

  /** The public key as an uncompressed point, in base64. */
  @Synchronized
  fun publicKey(): String {
    kept.getString(PUBLIC, null)?.let { return it }
    val pair = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec(CURVE)) }.generateKeyPair()
    val point = (pair.public as ECPublicKey).w
    val public = encode(byteArrayOf(4) + fixed(point.affineX) + fixed(point.affineY))
    // Both or neither: a public key without its private half would seal for no one.
    check(kept.edit().putString(PUBLIC, public).putString(PRIVATE, encode(pair.private.encoded)).commit())
    return public
  }

  fun open(sealed: String): String {
    val bytes = Base64.decode(sealed, Base64.DEFAULT)
    require(bytes.size > POINT + NONCE + TAG && bytes[0] == 4.toByte()) { "not a sealed notification" }
    val private = requireNotNull(kept.getString(PRIVATE, null)) { "no key yet" }
    val fresh = bytes.copyOfRange(0, POINT)
    val factory = KeyFactory.getInstance("EC")
    val curve = AlgorithmParameters.getInstance("EC")
      .apply { init(ECGenParameterSpec(CURVE)) }
      .getParameterSpec(ECParameterSpec::class.java)
    val point = ECPoint(
      BigInteger(1, fresh.copyOfRange(1, 1 + COORDINATE)),
      BigInteger(1, fresh.copyOfRange(1 + COORDINATE, POINT))
    )
    val shared = KeyAgreement.getInstance("ECDH").run {
      init(factory.generatePrivate(PKCS8EncodedKeySpec(Base64.decode(private, Base64.DEFAULT))))
      doPhase(factory.generatePublic(ECPublicKeySpec(point, curve)), true)
      generateSecret()
    }
    val key = hkdf(shared, fresh + Base64.decode(publicKey(), Base64.DEFAULT))
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(TAG * 8, bytes, POINT, NONCE))
    return String(cipher.doFinal(bytes, POINT + NONCE, bytes.size - POINT - NONCE), Charsets.UTF_8)
  }

  /** HKDF-SHA256 (RFC 5869) for one block: 32 bytes. */
  private fun hkdf(secret: ByteArray, salt: ByteArray): ByteArray {
    val extracted = hmac(salt, secret)
    return hmac(extracted, INFO.toByteArray(Charsets.UTF_8) + byteArrayOf(1))
  }

  private fun hmac(key: ByteArray, data: ByteArray): ByteArray =
    Mac.getInstance("HmacSHA256").run {
      init(SecretKeySpec(key, "HmacSHA256"))
      doFinal(data)
    }

  /** A coordinate in exactly 32 bytes: `BigInteger` drops leading zeros and may add a sign byte. */
  private fun fixed(value: BigInteger): ByteArray {
    val bytes = value.toByteArray()
    val from = maxOf(0, bytes.size - COORDINATE)
    return ByteArray(COORDINATE).also { bytes.copyInto(it, COORDINATE - (bytes.size - from), from) }
  }

  private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

  private companion object {
    const val CURVE = "secp256r1"
    const val INFO = "pi-roam-mobile notification 1"
    const val PUBLIC = "public"
    const val PRIVATE = "private"
    const val COORDINATE = 32
    const val POINT = 1 + 2 * COORDINATE
    const val NONCE = 12
    const val TAG = 16
  }
}
