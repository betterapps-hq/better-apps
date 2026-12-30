# @better-apps/queue-aws

Lets an app's customers have [webhooks](../../features/webhooks/README.md) put in an
[Amazon SQS](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/welcome.html) queue of their own
instead of sent to an address. Each makes a role in their own AWS account that can only send to that queue, so nobody
gives the app a key. The app needs an AWS account for it, and doesn't have to run there.

## Usage

```ts
import { amazonSqs } from "@better-apps/queue-aws"
import { webhooks } from "@better-apps/webhooks"

webhooks({
  encryptionKey: env.WEBHOOKS_KEY,
  queues: [
    amazonSqs({
      accountId: "444455556666",
      credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY },
      templateUrl: "https://acme-public.s3.eu-west-1.amazonaws.com/role-template.json"
    })
  ]
})
```

A customer then adds a destination with a `queue`:

```ts
await client.webhooks.create({
  queue: {
    type: "amazonSqs",
    queueUrl: "https://sqs.eu-west-1.amazonaws.com/111122223333/bookings",
    roleArn: "arn:aws:iam::111122223333:role/bookings"
  },
  events: ["booking.confirmed"]
})
```

[What a customer does](../../features/webhooks/docs/queues.md#at-amazon) has their steps.

## Setting it up

1. **Use an AWS account of the app's own.** Its 12 digits are `accountId`, and customers' roles trust it.
2. **Make a user or a role in it that can use customers' roles**, and pass its key as `credentials`. It needs only this:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{ "Effect": "Allow", "Action": "sts:AssumeRole", "Resource": "*" }]
   }
   ```

   An app that runs at Amazon has a role already, and no key to store. `credentials` can be a function that gets what
   that role has, such as `fromNodeProviderChain()` from `@aws-sdk/credential-providers`. It's called each time the app
   asks Amazon for one of its customers' roles, so it should keep what it got until that ends, as that one does.

3. **Put `role-template.json` in an S3 bucket that everyone can read**, and pass its address as `templateUrl`. The file
   is in this package. Customers can then create the role with one link. Amazon takes a template from S3 only. Without
   it, they make the role by hand.

Give each app its own AWS account when their organizations can have the same ids. The external ID is made from the
organization's id, so two apps in one account would say the same for two different customers. What belongs to no
organization is the app's own, and its external ID is `app`.

## A page that helps

The role has to be right in three places: which account it trusts, which external ID it asks for, and which queue it's
for. `useWebhookQueueTypes` has the first two, and `describeRole` makes the rest. It runs in a browser.

```tsx
import { describeRole } from "@better-apps/queue-aws/client"

const { queueTypes } = useWebhookQueueTypes()
const setup = queueTypes.find((queueType) => queueType.type === "amazonSqs")
const role = setup && describeRole(queueUrl, setup)
```

- **`setup`** has `accountId`, `externalId` and `templateUrl`.
- **`role.createUrl`** opens Amazon with the role filled in, in the queue's own region. The customer presses "Create
  stack", and copies the role's ARN from **Outputs**. It's `null` without a `templateUrl`.
- **`role.permissionPolicy`** is JSON to paste, for whoever makes the role by hand.
- **`role` is `null`** until `queueUrl` is the URL of a standard queue.

## Behavior

- **A role is tried before it's saved**, as this customer and as one that doesn't exist. When Amazon doesn't let the app
  in, or lets in the other one too, the field `roleArn` says so. That's also when the role asks for `org:*`.
- **What isn't tried is the queue itself**, since that would put a message in it. A test shows whether it works.
- Each message is the JSON that an address gets, as its body. It has no signature.
- Webhooks makes up to 10 calls a second to a queue, with up to 10 events and 1 MiB each.
- Amazon answers for each event of a call, so one can fail while the others arrive.
- When Amazon says that there are too many requests, webhooks waits and tries again. It doesn't use up a try.
- An event over 1 MiB fails with `TOO_LARGE`.
- FIFO queues are refused, since webhooks doesn't keep events in order.
- Requests only go to `sts.us-east-1.amazonaws.com` and to `sqs.<region>.amazonaws.com`. Regions in China and AWS
  GovCloud are refused.
- What a role gives ends after 15 minutes. It's only in memory, and never in the database.
- **It can only send to that one queue**, also when the customer's role can do more. The app asks for no more each time.
- A role in the app's own AWS account is refused, except for a queue of the app itself, which has no organization.
- **When the app's own credentials stop working**, no customer is blamed: events wait, no try is used up, and `onError`
  hears of it.
