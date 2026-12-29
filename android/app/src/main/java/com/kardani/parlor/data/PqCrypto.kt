package com.kardani.parlor.data

import android.util.Base64
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.bouncycastle.crypto.agreement.X25519Agreement
import org.bouncycastle.crypto.digests.SHA256Digest
import org.bouncycastle.crypto.generators.HKDFBytesGenerator
import org.bouncycastle.crypto.generators.X25519KeyPairGenerator
import org.bouncycastle.crypto.params.HKDFParameters
import org.bouncycastle.crypto.params.X25519KeyGenerationParameters
import org.bouncycastle.crypto.params.X25519PrivateKeyParameters
import org.bouncycastle.crypto.params.X25519PublicKeyParameters
import org.bouncycastle.pqc.crypto.mlkem.MLKEMGenerator
import org.bouncycastle.pqc.crypto.mlkem.MLKEMParameters
import org.bouncycastle.pqc.crypto.mlkem.MLKEMPublicKeyParameters
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

@Serializable
data class PqEnvelope(
    val pq: Int = 1,
    val iv: String = "",
    val ct: String = "",
)

@Serializable
data class PqPubKeyResponse(
    val suite: String = "",
    val keyId: String = "",
    val mlkem768Pub: String = "",
    val x25519Pub: String = "",
)

@Serializable
data class PqHandshakeResponse(
    val ok: Boolean = false,
    val sessionId: String = "",
    val mode: String = "hybrid",
    val suite: String = "",
    val verify: PqEnvelope = PqEnvelope(),
)

data class PqSession(
    val sessionId: String,
    val key: SecretKeySpec,
    val mode: String,
    val suite: String,
)

class PqCrypto(
    private val json: Json,
) {
    private val random = SecureRandom()
    private val jsonMedia = "application/json; charset=utf-8".toMediaType()

    @Volatile var session: PqSession? = null
        private set

    fun reset() {
        session = null
    }

    @Synchronized
    fun ensureSession(client: OkHttpClient, baseUrl: String): PqSession {
        session?.let { return it }
        val cleanBase = baseUrl.trimEnd('/')

        val pkReq = Request.Builder().url("$cleanBase/api/pq/pubkey").get().build()
        val pk = client.newCall(pkReq).execute().use { res ->
            if (!res.isSuccessful) error("PQ pubkey HTTP ${res.code}")
            json.decodeFromString<PqPubKeyResponse>(res.body?.string().orEmpty())
        }

        // 1. ML-KEM-768 encapsulation (NIST FIPS 203 via BouncyCastle 1.80)
        val mlkemPubBytes = Base64.decode(pk.mlkem768Pub, Base64.DEFAULT)
        val mlkemPub = MLKEMPublicKeyParameters(MLKEMParameters.ml_kem_768, mlkemPubBytes)
        val kemGen = MLKEMGenerator(random)
        val encapsulated = kemGen.generateEncapsulated(mlkemPub)
        val ssPq = encapsulated.secret
        val mlkemCt = encapsulated.encapsulation

        // 2. X25519 ephemeral key exchange
        val xGen = X25519KeyPairGenerator()
        xGen.init(X25519KeyGenerationParameters(random))
        val xKp = xGen.generateKeyPair()
        val clientXPriv = xKp.private as X25519PrivateKeyParameters
        val clientXPub = xKp.public as X25519PublicKeyParameters
        val serverXPub = X25519PublicKeyParameters(Base64.decode(pk.x25519Pub, Base64.DEFAULT), 0)

        val agree = X25519Agreement()
        agree.init(clientXPriv)
        val ssClassic = ByteArray(agree.agreementSize)
        agree.calculateAgreement(serverXPub, ssClassic, 0)

        // 3. Hybrid HKDF-SHA-256 derivation matching server.mjs
        val salt = ByteArray(16).also { random.nextBytes(it) }
        val ikm = ssPq + ssClassic
        val info = "parlor-pq-v1|hybrid|${pk.keyId}".toByteArray(Charsets.UTF_8)
        val hkdf = HKDFBytesGenerator(SHA256Digest())
        hkdf.init(HKDFParameters(ikm, salt, info))
        val keyBytes = ByteArray(32)
        hkdf.generateBytes(keyBytes, 0, 32)
        val secretKey = SecretKeySpec(keyBytes, "AES")

        val hsBody = buildJsonObject {
            put("keyId", pk.keyId)
            put("mode", "hybrid")
            put("mlkemCt", Base64.encodeToString(mlkemCt, Base64.NO_WRAP))
            put("x25519Pub", Base64.encodeToString(clientXPub.encoded, Base64.NO_WRAP))
            put("salt", Base64.encodeToString(salt, Base64.NO_WRAP))
        }.toString()

        val hsReq = Request.Builder()
            .url("$cleanBase/api/pq/handshake")
            .post(hsBody.toRequestBody(jsonMedia))
            .build()
        val hs = client.newCall(hsReq).execute().use { res ->
            if (!res.isSuccessful) error("PQ handshake HTTP ${res.code}")
            json.decodeFromString<PqHandshakeResponse>(res.body?.string().orEmpty())
        }

        val check = String(decrypt(secretKey, hs.verify, "verify|${hs.sessionId}"), Charsets.UTF_8)
        if (check != "parlor-pq-ok") error("PQ handshake verification mismatch")

        return PqSession(hs.sessionId, secretKey, hs.mode, hs.suite).also { session = it }
    }

    fun encrypt(key: SecretKeySpec, plaintext: ByteArray, aad: String): PqEnvelope {
        val iv = ByteArray(12).also { random.nextBytes(it) }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key, GCMParameterSpec(128, iv))
        cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        val ct = cipher.doFinal(plaintext)
        return PqEnvelope(
            pq = 1,
            iv = Base64.encodeToString(iv, Base64.NO_WRAP),
            ct = Base64.encodeToString(ct, Base64.NO_WRAP),
        )
    }

    fun decrypt(key: SecretKeySpec, env: PqEnvelope, aad: String): ByteArray {
        val iv = Base64.decode(env.iv, Base64.DEFAULT)
        val ct = Base64.decode(env.ct, Base64.DEFAULT)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
        cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        return cipher.doFinal(ct)
    }

    fun encryptString(s: PqSession, text: String, aad: String): String =
        json.encodeToString(encrypt(s.key, text.toByteArray(Charsets.UTF_8), aad))

    fun decryptString(s: PqSession, envelopeJson: String, aad: String): String {
        val env = json.decodeFromString<PqEnvelope>(envelopeJson)
        return String(decrypt(s.key, env, aad), Charsets.UTF_8)
    }
}
