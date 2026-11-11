"""Fail closed if the installed native plugin falls back to another platform."""


def main():
    import mlx.core as mx
    from vllm.platforms import current_platform

    if not mx.metal.is_available() or not type(current_platform).__module__.startswith(
        "vllm_metal"
    ):
        raise RuntimeError(f"Expected Metal GPU platform, got {type(current_platform).__module__}")
    from vllm.entrypoints.cli.main import main as serve

    serve()


if __name__ == "__main__":
    main()
