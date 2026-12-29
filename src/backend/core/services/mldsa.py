"""
ML-DSA-65 (FIPS 204), a post-quantum signature, for the tokens our services
exchange.

Neither PyJWT nor joserfc know it yet, while cryptography does: this module
teaches it to PyJWT, with the "AKP" JSON Web Keys that jose reads in yhub and in
the y-provider. It can go away once these libraries support it.
"""

import base64
import hashlib
import json

import jwt
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.mldsa import (
    MLDSA65PrivateKey,
    MLDSA65PublicKey,
)
from cryptography.hazmat.primitives.serialization import load_pem_private_key
from jwt.algorithms import Algorithm

ALGORITHM = "ML-DSA-65"
KEY_TYPE = "AKP"


def _encode(value):
    """Encode bytes in base64url, without padding."""
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


def _decode(value):
    """Decode base64url, without padding."""
    return base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))


class MLDSA65Key:
    """
    An ML-DSA-65 key, private or public.

    It has the part of the interface of the keys of joserfc and PyJWT that the
    JWT services use.
    """

    def __init__(self, key):
        """Wrap a key of cryptography."""
        self.key = key
        public_key = key.public_key() if isinstance(key, MLDSA65PrivateKey) else key
        self.pub = _encode(public_key.public_bytes_raw())

    @classmethod
    def import_key(cls, private_key, parameters=None):  # pylint: disable=unused-argument
        """Import a PEM encoded private key. Its parameters are always the same."""
        key = load_pem_private_key(private_key.encode("utf-8"), password=None)
        if not isinstance(key, MLDSA65PrivateKey):
            raise ValueError(f"The private key is not an {ALGORITHM} key.")
        return cls(key)

    @classmethod
    def from_jwk(cls, jwk):
        """Import a public key, as published in a JWKS."""
        if jwk.get("kty") != KEY_TYPE or jwk.get("alg") != ALGORITHM:
            raise ValueError(f"The JWK is not an {ALGORITHM} key.")
        return cls(MLDSA65PublicKey.from_public_bytes(_decode(jwk["pub"])))

    def thumbprint(self):
        """Return the RFC 7638 thumbprint of the key."""
        members = json.dumps(
            {"alg": ALGORITHM, "kty": KEY_TYPE, "pub": self.pub},
            separators=(",", ":"),
        )
        return _encode(hashlib.sha256(members.encode("ascii")).digest())

    @property
    def kid(self):
        """Return the identifier of the key, as advertised in the JWKS."""
        return self.thumbprint()

    def as_public_dict(self):
        """Return the public half of the key, as a JWK."""
        return {
            "kty": KEY_TYPE,
            "alg": ALGORITHM,
            "use": "sig",
            "kid": self.kid,
            "pub": self.pub,
        }


class MLDSA65Algorithm(Algorithm):
    """ML-DSA-65, for PyJWT."""

    def prepare_key(self, key):
        """Accept a key of cryptography, or a PEM encoded private key."""
        if isinstance(key, (MLDSA65PrivateKey, MLDSA65PublicKey)):
            return key
        return MLDSA65Key.import_key(key).key

    def sign(self, msg, key):
        """Sign a message."""
        return key.sign(msg)

    def verify(self, msg, key, sig):
        """Verify the signature of a message."""
        try:
            key.verify(sig, msg)
        except InvalidSignature:
            return False
        return True

    @staticmethod
    def to_jwk(key_obj, as_dict=False):
        """Return the public half of a key, as a JWK."""
        jwk = MLDSA65Key(key_obj).as_public_dict()
        return jwk if as_dict else json.dumps(jwk)

    @staticmethod
    def from_jwk(jwk):
        """Import a public key from a JWK."""
        return MLDSA65Key.from_jwk(json.loads(jwk) if isinstance(jwk, str) else jwk).key


jwt.register_algorithm(ALGORITHM, MLDSA65Algorithm())
