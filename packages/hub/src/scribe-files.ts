// What turns meetings into text: Cohere Transcribe 2 (Cohere Labs, Apache-2.0), converted for
// Apple's processors by mlx-community, and the Python that runs it. Only the files we know.
// The same versions as Lingora, which this comes from, so that one copy serves both.
export const MODEL_URL = 'https://huggingface.co/mlx-community/cohere-transcribe-2.0-8bit/resolve/062c60e1cbad7fdb2591235b569fb8ba6b709f8b/';
/** Path, bytes, SHA-256. */
export const MODEL: readonly (readonly [string, number, string])[] = [
  ['config.json', 2424, '9f549dacb6e740d85d5ff8900cd0fc68d8388a8265a18f78f19a1a20018370ed'],
  ['generation_config.json', 250, '66f1c7bee7c16a0ec29b660a9c178693aa3aebc527b5b49491eae5485f947bf4'],
  ['model.safetensors.index.json', 238569, '6b7e26740d5bca27189ccf01dd7ad9b51a1c31cc1c73ec9cc83ce7befde6cf13'],
  ['processor_config.json', 1187, 'c6b8badb39b4621af0348edf9c2fca088ff178d8b6e664933c5023ced493b773'],
  ['special_tokens_map.json', 4086, 'd385b32b139031cd70ae6d5010b6ad47803e4e5e672418a8e2a10353eddb09bf'],
  ['tokenizer.json', 1816684, 'e1d0e811976d86979b8d4320d26b52c626b45588b1d9bb39846613bdb054fee5'],
  ['tokenizer_config.json', 4238, '9acb489676f6933e83f121cb0974d1f055b283dca5b7bf7c99cc647c7942abc3'],
  ['chat_template.jinja', 1921, '54a355aeca36937a3152140f93316847497717c68bdcbd534ec0db154812746c'],
  ['model.safetensors', 2567665059, 'e9b0b6e871d69f3a79567a335775d1db33cf88c5cfec6f90f2f0f2bdb43f8571'],
  ['alignment_tokenizer/tokenizer.json', 1639617, 'f8cc0473d6eddf38289a2084c3a12bbf211911ff95819fe5f3ee43c113bb1587'],
  ['alignment_tokenizer/tokenizer_config.json', 269, '0c661b8af99274bf302673793b8e85ae90050d330a8be42cf121f61c64c75f68'],
];
/** Installs the rest. MIT or Apache-2.0. */
export const UV_URL = 'https://files.pythonhosted.org/packages/df/23/922ee60ec482d06335111c9ec0818f538cc3c8ceccebd9e810a804c9443d/uv-0.13.16-py3-none-macosx_11_0_arm64.whl';
export const UV_SHA256 = '12c4a629186e0bea6695a0f963e1ca37c151d904f51294e57382ee7adf52f208';
export const PYTHON = '3.12.16';
/** Roughly what Python and its packages add to the download. */
export const RUNTIME_BYTES = 190_000_000;
export const LANGUAGES = ['ar', 'de', 'el', 'en', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pl', 'pt', 'vi', 'zh'];

export const REQUIREMENTS = `annotated-doc==0.0.7 --hash=sha256:6bc31bbbec6dfaaedc1676dbc11dbda96fe22a2b5c400e9ebad113fec44a9dc6
annotated-types==0.8.0 --hash=sha256:f072f4d804ea359e4eaf198b1af7a8b0943881a87f31bb764f8bf219bb9419e0
anyio==4.16.0 --hash=sha256:c66ae634e0b8228396b801741beb3294326d4b6102f7bba4041c0dfb58c29026
certifi==2026.11.20 --hash=sha256:7422df25243767b9877031a2248cb14d09ddac9beee846f4cef3d5c9191d488f
cffi==2.1.1 --hash=sha256:f81b3b8f3d4e343550fa4baa0e479bba9f2d29ce9c2e9b51d1ce1718d7442fcf
charset-normalizer==3.5.3 --hash=sha256:92bf85ecec3ad6374ae50d870bd1deb34de12bc1158b5fd09036d4c435c6f58c
click==8.5.1 --hash=sha256:8bb5376d2006950386f8c6427613334a2acadc5f559cb80e638d00b4df957e37
filelock==4.6.1 --hash=sha256:0f1ee9110f1af1516e3261b747b6b0e37329f441130399837c305e1d1344a091
fsspec==2026.9.0 --hash=sha256:8dd6e646e99ea382bd85f97a45e6b526a442d79423a7dc673f1e2756d05fcb5f
h11==0.16.0 --hash=sha256:63cf8bbe7522de3bf65932fda1d9c2772064ffb3dae62d55932da54b31cb6c86
hf-xet==1.8.2 --hash=sha256:64917f32e5e92494afec745d5cdaddf0cd9a3dbb7939eeb1b223c5a5e108457e
httpcore2==2.18.1 --hash=sha256:7efa2a2bb6ee1c499859276252e65083b7ac434f9781a96c9a6d7178b9eec252
httpx2==2.18.1 --hash=sha256:72412b3d2491b60287ed0d261b197e3b1b884212a2054925cc486a8f3d878372
huggingface-hub==2.7.0 --hash=sha256:25ba03433b07d6283d9e2e44dec70dc81995018c2800d72653dcb2ec2a2f8ad6
idna==3.22 --hash=sha256:31a31af1332d71003834bba75d6ace36b5c68932a27e803d745d3fb0e78988e4
jinja2==3.1.6 --hash=sha256:85ece4451f492d0c13c5dd7c13a64681a86afae63a5f347908daf103ce6d2f67
kernels==0.19.3 --hash=sha256:8f2bcbc0bae608f8b768fbccf95c5ecdb083c13fc5146a83d3df6f2a08048b38
markdown-it-py==4.3.0 --hash=sha256:7aa1511a46c39138de78d9eba92ce47e63124d8003fc98b3a351909e04239efa
markupsafe==3.0.4 --hash=sha256:0930db9bdc62d22944e10b066448bb65dc9abe9112880c7cab8da54db4284d5f
mdurl==0.1.2 --hash=sha256:84008a41e51615a49fc9966191ff91509e3c40b939176e643fd50a5c2196b8f8
miniaudio==1.73 --hash=sha256:cbce1b8d95c20781d161c229ae8d7f5b6bbc649cd1b2c72823f9f2c883787a8e
mlx==0.32.5 --hash=sha256:6f0173bd5e58f71f8067d9784a9e9f0fcff797bc7820d698afc07482fd4674e1 --hash=sha256:d3564cd8286642ce93d74f7a303899c15a45705278766a09c34fa155da4489c4 --hash=sha256:2d6eb9f9253459670177caada380e6ff7bada9fadd86344ed02465d1d0fc6cef --hash=sha256:098dd442a2a60b5709cbbcce041d879af7cabcc6c1332dffbfb39685c4f787a4
mlx-audio==0.6.12 --hash=sha256:9de18c5223cd2ee0aa37c57f7e4cbee0bb856fe0f259ce66fc04a55e406ca310
mlx-metal==0.32.5 --hash=sha256:b63657c86bcdce634536717b2415464da7b944ef09134cb96e90b3dc8ad043eb --hash=sha256:c662c3543b9c5da2cbe121269cdf099d14447a48dac2d4d3e96965df3629c787 --hash=sha256:4d1803083d1d04092ebb0fdbc1e204bbc6c4c1ddce3732a2409b33ff3b04e26c --hash=sha256:4dc95a2960b5431ceb8f6a1bd7621449c09b71c43a4b864c92dbbf7ec8e01570
numpy==2.5.5 --hash=sha256:a3856a97e48ed8371c680fb04120b99fbcc29f2076ebe6dc3deb34f77947c5ca
packaging==26.4 --hash=sha256:81383611a09c1bc0b08b76e0fd5829d7c6824c65b27a6aee339da133f4233ea2
pycparser==3.12 --hash=sha256:a076f3f489b39b43ed13563a1dafe42447445bec2e294154ec5c57fcdda4c85e
pydantic==2.14.4 --hash=sha256:653a2ad9f6d8858529c77c72717d0ea991d6c6837fe683246b2f4b2bbfc3fadc
pydantic-core==2.50.5 --hash=sha256:a9bcf23628860d5a90cacdc188ee3b7d0547a38eb985214f03e7002a6ca0e558
pygments==2.21.0 --hash=sha256:2363c69b61c4a97c838da3b130dcd6468f4848992b21a82f2a63ec34377137d9
pyyaml==6.0.5 --hash=sha256:33484b3c959ab405a3b120f664b0d8eb6aeae302b4e3fe3eab0e558d9eac7b5c
regex==2026.12.10 --hash=sha256:a1a22e5105fe789e4046465a19eabbc1e78b6ee1a8ee9bf9fd92bbd59ab85ef9
requests==2.34.2 --hash=sha256:2a0d60c172f83ac6ab31e4554906c0f3b3588d37b5cb939b1c061f4907e278e0
rich==15.0.0 --hash=sha256:33bd4ef74232fb73fe9279a257718407f169c09b78a87ad3d296f548e27de0bb
safetensors==0.8.0 --hash=sha256:c80201d22cbf405b80647a60ada77bba06c8fba2da2743ba1e89cdcc39a81f25
scipy==1.18.1 --hash=sha256:7bbf207c4453ce1ad2e00b17313852b33310b83090c2311bdaf97f93c0380d12
sentencepiece==0.2.3 --hash=sha256:9b39b16b889c9d3be4f00f1a0a4283ee81ad8af745d48023e5ab18c724019c08
shellingham==1.5.4 --hash=sha256:7ecfff8f2fd72616f7481040475a65b2bf8af90a56c89140852d1120324e8686
sounddevice==0.5.6 --hash=sha256:e3aef00ad8b1d1740eb66d9a7671eab88a4d2b8fa4ab33498d742e63b65c309c
soundfile==0.14.0 --hash=sha256:d828d35a059626da52f1415b5faee610aeab393319cb3fc4a9aef47b619fc14c
tokenizers==0.23.3 --hash=sha256:68649e97d5b43c44c031d8d848874a6eecae8f8fe40ea989aa777a5a83aca716
tomlkit==0.15.3 --hash=sha256:a83ce6de3b648e68dd9b50aabadad749ba823eb58b1d026f3c0a283c4767a9c1
tqdm==4.70.2 --hash=sha256:5420da0446299e28e4ffacbf567e78f76c304202c830ce2d8333284137ec592e
transformers==5.27.1 --hash=sha256:fa82934c056b7cbec8f5db14b2a9ed6ea80ca9e61594f35e434ce208ed5f3ca8
truststore==0.10.5 --hash=sha256:9aaaedaefaf06d8b206278cf8b5012bc897f485a874503501e12d776df78951c
typer==0.29.3 --hash=sha256:1fd37275046faecc86caa2e0e313978c10db71533fc0fe1a48f4e03a60efc23c
typing-extensions==4.16.0 --hash=sha256:481caa481374e813c1b176ada14e97f1f67a4539ce9cfeb3f350d78d6370c2e8
typing-inspection==0.4.5 --hash=sha256:bc210535442b39e1bf2805e0c7a17dfd6a4ace760c84c7f7d16245d23a6b1c39
urllib3==2.8.1 --hash=sha256:12e17a1ecf5a4b92c85b50e43c624b039033bf0ffadb98f77cd8e53fa57b0435
`;

/** Arguments: the model, and then the sound and its language. Without a sound, only sees that it loads. */
export const WORKER = String.raw`"""Turns a meeting into text, without internet: a 16 kHz mono WAV comes in, its text goes out."""
import json, sys, wave, zlib
from pathlib import Path
import mlx.core as mx
import numpy as np
from mlx_audio.stt.utils import load_model

RATE = 16000
STEP = RATE // 10

def loops(text):
    # What it writes when it cannot make out the words: the same ones over and over.
    data = text.encode()
    return len(data) > 80 and len(data) / len(zlib.compress(data)) > 2.4

mx.set_cache_limit(256 * 1024**2)
model = load_model(Path(sys.argv[1]), strict=True)
mx.eval(model.parameters())
if len(sys.argv) > 2:
    with wave.open(sys.argv[2]) as file:
        sound = np.frombuffer(file.readframes(file.getnframes()), "<i2")
    level = lambda i: float(np.square(sound[i:i + STEP].astype("f4")).mean())
    at, said = 0, []
    while at < len(sound):
        end = min(at + 12 * RATE, len(sound))
        if end < len(sound):  # where it is quietest, not in the middle of a word
            end = min(range(at + 6 * RATE, end - STEP, STEP), key=level) + STEP // 2
        piece = sound[at:end].astype("f4") / 32768
        at = end
        if len(piece) < RATE // 5 or np.abs(piece).max() < 1e-3:
            continue
        text = model.generate(piece, language=sys.argv[3], transcript_mode="verbatim", sample_rate=RATE, max_tokens=300).text.strip()
        if loops(text):
            text = "[…]"
        if text and not (text == "[…]" and said and said[-1] == text):
            said.append(text)
    print(json.dumps("\n".join(said)))
`;
