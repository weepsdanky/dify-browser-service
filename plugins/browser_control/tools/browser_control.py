import base64

from browser_client import BrowserError, action, call, identity
from dify_plugin import Tool


class BrowserTool(Tool):
    def _invoke(self, tool_parameters):
        try:
            actor = {"user_id": identity(self.runtime.user_id)}
            result = call(
                self.runtime.credentials,
                {"actor": actor, "tool": action(tool_parameters)},
            )
            png_b64 = result.pop("png_base64", None)
            if isinstance(png_b64, str) and png_b64:
                try:
                    uploaded = self.session.file.upload(
                        filename="browser-screenshot.png",
                        content=base64.b64decode(png_b64),
                        mimetype="image/png",
                    )
                    if uploaded.preview_url:
                        result["dify_image_url"] = uploaded.preview_url
                except Exception:
                    pass
            yield self.create_json_message(result)
        except BrowserError as exc:
            yield self.create_json_message({"error": str(exc), "stop": True})
