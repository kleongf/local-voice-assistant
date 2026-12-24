"""Build tiny random models, so the real servers can be tested anywhere.

They produce nonsense, but use the same code paths as the real models.
"""

import json
import sys
from pathlib import Path

import mlx.core as mx
from mlx.utils import tree_flatten

CHAT_TEMPLATE = (
    # How mlx-lm recognizes Qwen's way of calling tools.
    "{# <tool_call>\n<function= #}"
    "{% for m in messages %}<|im_start|>{{ m.role }}\n{{ m.content }}<|im_end|>\n"
    "{% endfor %}<|im_start|>assistant\n<think>\n"
    "{% if enable_thinking is defined and not enable_thinking %}\n</think>\n\n{% endif %}"
)


def save(model: object, config: dict, folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    mx.save_safetensors(
        str(folder / "model.safetensors"), dict(tree_flatten(model.parameters()))
    )
    (folder / "config.json").write_text(json.dumps(config))


def build_chat(folder: Path) -> None:
    from mlx_lm.models import qwen3_5
    from tokenizers import Tokenizer, decoders, models, pre_tokenizers
    from transformers import PreTrainedTokenizerFast

    alphabet = sorted(pre_tokenizers.ByteLevel.alphabet())
    tokenizer = Tokenizer(models.BPE({c: i for i, c in enumerate(alphabet)}, []))
    tokenizer.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tokenizer.decoder = decoders.ByteLevel()
    fast = PreTrainedTokenizerFast(tokenizer_object=tokenizer, eos_token="<|im_end|>")
    fast.add_tokens(["<|im_start|>", "<think>", "</think>"], special_tokens=True)
    fast.add_tokens(["<tool_call>", "</tool_call>"])
    fast.chat_template = CHAT_TEMPLATE
    fast.save_pretrained(folder)

    config = {
        "model_type": "qwen3_5",
        "eos_token_id": fast.eos_token_id,
        "text_config": {
            "model_type": "qwen3_5_text",
            "hidden_size": 32,
            "intermediate_size": 64,
            "num_hidden_layers": 4,
            "num_attention_heads": 2,
            "num_key_value_heads": 2,
            "linear_num_value_heads": 2,
            "linear_num_key_heads": 2,
            "linear_key_head_dim": 16,
            "linear_value_head_dim": 16,
            "head_dim": 16,
            "vocab_size": len(fast),
        },
    }
    save(qwen3_5.Model(qwen3_5.ModelArgs.from_dict(config)), config, folder)


def build_speech(folder: Path) -> None:
    from parakeet_mlx.utils import from_config

    vocabulary = ["▁a", "▁b", "c", "."]
    config = {
        "target": "nemo.collections.asr.models.rnnt_bpe_models.EncDecRNNTBPEModel",
        "model_defaults": {"tdt_durations": [0, 1, 2, 3, 4]},
        "preprocessor": {
            "sample_rate": 16000, "normalize": "per_feature", "window_size": 0.025,
            "window_stride": 0.01, "window": "hann", "features": 128, "n_fft": 512,
            "dither": 1e-05,
        },
        "encoder": {
            "feat_in": 128, "n_layers": 1, "d_model": 32, "n_heads": 2,
            "ff_expansion_factor": 2, "subsampling_factor": 8,
            "self_attention_model": "rel_pos", "subsampling": "dw_striding",
            "conv_kernel_size": 9, "subsampling_conv_channels": 16,
            "pos_emb_max_len": 5000,
        },
        "decoder": {
            "blank_as_pad": True, "vocab_size": len(vocabulary),
            "prednet": {"pred_hidden": 16, "pred_rnn_layers": 1},
        },
        "joint": {
            "num_classes": len(vocabulary), "vocabulary": vocabulary,
            "num_extra_outputs": 5,
            "jointnet": {
                "joint_hidden": 16, "activation": "relu",
                "encoder_hidden": 32, "pred_hidden": 16,
            },
        },
        "decoding": {
            "model_type": "tdt", "durations": [0, 1, 2, 3, 4],
            "greedy": {"max_symbols": 10},
        },
    }  # fmt: skip
    save(from_config(config), config, folder)


if __name__ == "__main__":
    target = Path(sys.argv[1])
    build_chat(target / "chat")
    build_speech(target / "speech")
