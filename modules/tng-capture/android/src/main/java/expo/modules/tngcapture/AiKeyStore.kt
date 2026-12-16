package expo.modules.tngcapture

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// The background reader's copy of the ILMU key. It is encrypted with a key that never leaves
// Android Keystore and kept in no-backup storage, so it is not in Google backups or exported files.
// The app writes it when you save the key in Direct mode and deletes it when you remove the key
// or switch to the USB helper.
internal object AiKeyStore {
  private const val ALIAS = "mybudget-background-ai"
  private const val TRANSFORMATION = "AES/GCM/NoPadding"

  private fun file(context: Context) = AtomicFile(File(context.noBackupFilesDir, "ai-key.bin"))

  fun has(context: Context) = File(context.noBackupFilesDir, "ai-key.bin").exists()

  @Synchronized
  fun save(context: Context, apiKey: String?) {
    if (apiKey.isNullOrEmpty()) {
      file(context).delete()
      keyStore().deleteEntry(ALIAS)
      return
    }
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, secretKey())
    val sealed = cipher.iv + cipher.doFinal(apiKey.toByteArray(Charsets.UTF_8))
    val target = file(context)
    val stream = target.startWrite()
    try {
      stream.write(byteArrayOf(cipher.iv.size.toByte()) + sealed)
      target.finishWrite(stream)
    } catch (error: Exception) {
      target.failWrite(stream)
      throw error
    }
  }

  @Synchronized
  fun read(context: Context): String? = try {
    val bytes = file(context).readFully()
    val ivSize = bytes[0].toInt()
    val key = keyStore().getKey(ALIAS, null) as? SecretKey ?: return null
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 1, ivSize))
    String(cipher.doFinal(bytes, 1 + ivSize, bytes.size - 1 - ivSize), Charsets.UTF_8)
  } catch (_: FileNotFoundException) {
    null
  } catch (_: Exception) {
    // Keystore entries can be lost (for example after a device reset). Opening the app writes a new copy.
    null
  }

  private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun secretKey(): SecretKey {
    (keyStore().getKey(ALIAS, null) as? SecretKey)?.let { return it }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    generator.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build())
    return generator.generateKey()
  }
}
