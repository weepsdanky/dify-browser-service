from browser_client import BrowserError, call
from dify_plugin import ToolProvider
from dify_plugin.errors.tool import ToolProviderCredentialValidationError


class BrowserProvider(ToolProvider):
    def _validate_credentials(self, credentials):
        try:
            if call(credentials, {"check": True}).get("ok") is not True:
                raise BrowserError("invalid_credentials")
        except BrowserError as exc:
            raise ToolProviderCredentialValidationError(str(exc)) from None
