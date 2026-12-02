// The extension identity (ADR 0007). The public key goes into the extension manifest as `key`, which
// fixes its id on Chrome, so the app can allow exactly that origin. The private half was not kept:
// an unpacked extension does not need it.

export const EXTENSION_PUBLIC_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA1ArDZlVptqNCz2ip0YZNniXSOdoT0V5LXIJABT1u+fQAhVKdx4KnhOo4rwdkK4hMyFJ9wOppUesfJ6SgaN9Bjvh7+JI4YaQVjaZUssgaasrwINBw8dUaHuGes8AkpDH7EJbQX6HBJ8VMH/CD1E6c96oS5rpAzmRU/ZESd/OBUPgiNqgbje0OmZVzGjKfhULDQTvqVcjP4JkJcNx1t8Bgk3pa9febSU0HfgodlDdcJq5qVKp/EyxBij433cdljs43WwTQIQ0AAya2PfLOHOsAIWIdpNepr0Df3XkcTOFT7KfTLXCYKuvHGjAJPAsVK80/wJZOrztIb3+vTuD9d+ZSRQIDAQAB";

export const EXTENSION_ID = "kmdggcdegkpeoilillfbdhmailnpepdb";
