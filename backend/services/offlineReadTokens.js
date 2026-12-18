const { createPrivateKey, createPublicKey, sign, verify, randomBytes } = require("node:crypto");

function offlineVerifier(pem) {
  const publicKey = pem?.type === "public" ? pem : createPublicKey(pem);
  if (publicKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") throw new Error("Offline signing requires P-256.");
  return {
    read(token) {
      if (typeof token !== "string" || token.length > 4000 || !/^[\w-]+\.[\w-]{86}$/.test(token)) return null;
      const [encoded, signature] = token.split(".");
      if (!verify("sha256", Buffer.from(encoded), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(signature, "base64url"))) return null;
      return JSON.parse(Buffer.from(encoded, "base64url"));
    },
  };
}

function offlineSigner(pem) {
  const key = createPrivateKey(pem);
  const verifier = offlineVerifier(createPublicKey(key));
  return {
    ...verifier,
    issue(claims) {
      const encoded = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const signature = sign("sha256", Buffer.from(encoded), { key, dsaEncoding: "ieee-p1363" });
      return `${encoded}.${signature.toString("base64url")}`;
    },
  };
}

function publicDeviceKey(raw) {
  if (typeof raw !== "string" || !/^[\w-]{87}$/.test(raw)) return null;
  const point = Buffer.from(raw, "base64url");
  if (point[0] !== 4 || point.toString("base64url") !== raw) return null;
  try {
    return createPublicKey({ format: "jwk", key: {
      kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url"),
    } });
  } catch {
    return null;
  }
}

function verifyProof(deviceKey, challenge, proof) {
  const key = publicDeviceKey(deviceKey);
  return key && typeof proof === "string" && /^[\w-]{86}$/.test(proof) &&
    verify("sha256", Buffer.from(challenge), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(proof, "base64url"));
}

module.exports = { offlineSigner, offlineVerifier, publicDeviceKey, verifyProof, nonce: () => randomBytes(24).toString("base64url") };
