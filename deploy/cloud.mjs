import { approve, cloudGrant, initialize } from '../src/cloud.mjs'

const [command, reference, email] = process.argv.slice(2)
const dir = process.env.CLOUD_ACCESS_DIR || '.local/cloud-access'
if (command === 'init') initialize(dir)
else if (command === 'signing-key') console.log(cloudGrant(dir).secret)
else if (command === 'approve' && reference && email) console.log(approve(dir, reference, email))
else throw new Error('Use init, signing-key, or approve pending_REFERENCE operator@example.org')
