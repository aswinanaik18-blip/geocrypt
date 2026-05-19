import os
import json
import base64
from cryptography.hazmat.primitives.ciphers.aead import AESGCM


def aes_encrypt(data: bytes):
    key = AESGCM.generate_key(bit_length=256)
    aesgcm = AESGCM(key)
    nonce = os.urandom(12)  # recommended size
    ciphertext = aesgcm.encrypt(nonce, data, None)

    return ciphertext, key, nonce


def aes_decrypt(ciphertext: bytes, key: bytes, nonce: bytes):
    aesgcm = AESGCM(key)
    return aesgcm.decrypt(nonce, ciphertext, None)


# ─────────────────────────────────────────────────────────────────────
# WRAPPER FUNCTIONS — For file_management.py compatibility
# ─────────────────────────────────────────────────────────────────────

def encrypt_aes_gcm(data: bytes):
    """
    Encrypt data with AES-256-GCM.
    Returns: (encrypted_content, key_material)
    where key_material is a JSON string with base64-encoded key and nonce
    """
    ciphertext, key, nonce = aes_encrypt(data)
    
    # Combine key and nonce into a JSON string (base64-encoded)
    key_material = json.dumps({
        "key": base64.b64encode(key).decode('utf-8'),
        "nonce": base64.b64encode(nonce).decode('utf-8'),
    })
    
    return ciphertext, key_material


def decrypt_aes_gcm(encrypted_content: bytes, key_material: str):
    """
    Decrypt content with AES-256-GCM.
    key_material is a JSON string containing base64-encoded key and nonce
    Returns: decrypted_content
    """
    key_data = json.loads(key_material)
    key = base64.b64decode(key_data["key"])
    nonce = base64.b64decode(key_data["nonce"])
    
    return aes_decrypt(encrypted_content, key, nonce)

