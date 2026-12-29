import { afterEach, expect, it, vi } from "vite-plus/test"
import { signHeaders } from "./sign.js"

afterEach(() => void vi.useRealTimers())

const key = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" }
const request = {
  host: "example.amazonaws.com",
  service: "service",
  region: "us-east-1",
  headers: { "content-type": "application/x-www-form-urlencoded" },
  body: "Param1=value1"
}

it("signs a request as Amazon's own example does", async () => {
  vi.useFakeTimers({ now: new Date("2015-08-30T12:36:00Z"), toFake: ["Date"] })
  expect(await signHeaders(key, request)).toEqual({
    "content-type": "application/x-www-form-urlencoded",
    "x-amz-date": "20150830T123600Z",
    authorization:
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, " +
      "SignedHeaders=content-type;host;x-amz-date, " +
      "Signature=ff11897932ad3f4e8b18135d722051e5ac45fc38421b1da7b9d196a0fe09473a"
  })
})

it("signs the token of a session too", async () => {
  const headers = await signHeaders({ ...key, sessionToken: "a token" }, request)
  expect(headers).toMatchObject({ "x-amz-security-token": "a token" })
  expect(headers["authorization"]).toContain("SignedHeaders=content-type;host;x-amz-date;x-amz-security-token,")
})
