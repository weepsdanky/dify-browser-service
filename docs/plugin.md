# Connect Browser Control to Dify

Use the standard Dify Tool Plugin and the companion New Agent Skill. The plugin signs requests to `POST /plugin/tool` with HMAC-SHA256. It takes the EndUser UUID from `runtime.user_id` and sends only `user_id` in the actor object. The service holds the app configuration. No Dify source changes are required.

## Prepare the app

Publish a New Agent with authenticated Web App users. Record its site code and, for dynamic verification, create a Service API key for that app. Enable `WEBAPP_ACCOUNT_PASSPORT_ENABLED=true` for native Web App sign-in.

When a user opens the viewer link, the portal verifies available Dify cookies (`webapp_access_token` or `access_token`) against `DIFY_API_URL`. If cookies are unavailable across domains, the portal prompts the user to sign in with a Dify account.

## Configure grants

Generate a separate signing key for each app with `openssl rand -hex 32`. Choose one of the following configurations, replace the placeholders and save the array in `.local/plugin-grants.json`. Set permissions with `chmod 600 .local/plugin-grants.json`. Keep both keys out of chats, source control and the Skill.

### Dynamic verification

The service calls `GET /v1/end-users/<end_user_id>` using the app's Service API key. It accepts authenticated users with `is_anonymous === false` and rejects anonymous users with `403 unbound_user`. Successful lookups are cached for ten minutes.

```json
[
  {
    "secret": "<64 lowercase hexadecimal characters>",
    "user_from": "end-user",
    "app_code": "<Web App site code>",
    "app_api_key": "<Dify Service API key>"
  }
]
```

### Static mapping

Map each allowed EndUser UUID to the Dify account UUID of the operator. Portal sign-in still requires a connection to Dify.

```json
[
  {
    "secret": "<64 lowercase hexadecimal characters>",
    "user_from": "end-user",
    "users": {
      "<app EndUser UUID>": "<operator account UUID>"
    }
  }
]
```

## Install and verify

1. Follow the [deployment guide](deployment.md) to build the packages and start the service.
2. Install `dist/browser_control-0.0.1.difypkg` using your approved plugin installation process. The plugin identifier is `browsercontrol/browser_control`.
3. Configure the API origin and the same signing key in the plugin credentials. Use a private HTTPS origin such as `https://browser-api.example.org` without a path. Inside a container, localhost refers to that container. Make sure the plugin daemon can reach the service.
4. Select a model that supports tool calls. Add `browser_control`, upload `dist/browser-plugin.zip`, enable attachment access and republish. Instruct the agent to follow the Skill and pause for human actions.
5. Sign in, attach the [sample request](../fixture/sample-request.txt) and ask the agent to open a repair request in a new browser. Take control and enter the value from `.local/code` directly in the demo form. Return control and reply "continue" in the conversation. Review and submit the form yourself. Return control again and ask the agent to verify the receipt.
