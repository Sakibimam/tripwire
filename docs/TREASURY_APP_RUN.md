# The treasury operated from the web app

Tokens, several post-quantum keys, replacing a lost key, replacing the owner and calling another
contract, each done from
the treasury section of the web app against Diana (chain 9800). One treasury,
`0xb46DAA2b543cF2AeD3b1949965685930a9a12FA0`, created through the current factory
`0xadd0cbe91e1b1f866fa8e476ec53da9325b657c0` on the canonical registry.

How it was driven: a browser running the built app, with the build account
`0x326d18aA814546447f66fDaDce9013Ca3034aE50` behind a scripted stand-in for a wallet. It was not
the QoreX extension. Every accepted row is a real Diana transaction whose receipt was read back
with status 1. Every refused row was stopped by the page's simulation before anything was sent.

The token is `0x380b9b8428e143457befe3343892d28fa922a87a`, a stand-in deployed for Tripwire's
record: anyone can mint it and it is worth nothing. It is not a real Diana asset. The staking
contract `0xeafa71e06178280ad0837463d6ce6461e5736d11` is also a stand-in that only records a balance. The "other
account" in the owner rows is `0x550feA057AbbcDfaD41bD29576E61bA42819B2bd`, which never sent
anything; both owner changes were sent by the build account, the second one while it was not
the owner.

The explorer opens on Mainnet; choose Testnet at its top to see a receipt.

| Step | Result | Transaction or the page's message |
|---|---|---|
| Create the treasury through the factory (limit 0.2 QOR a day, 0.3 QOR deposited) | accepted | [0x00d9b4c1…](https://explore.qore.network/tx/408245C0E73D8CC34521C38FB269E4BB90F07BFB1AD0DEAB601E01F592749CF0) `0x00d9b4c1f03abd6850fe2ba279a98d8436520796f97adeebd30d30ba3dcf7c99` |
| Mint 100 stand-in tokens to the treasury | accepted | [0x65195cfc…](https://explore.qore.network/tx/78850B27744E94D8B547B6435E44A17DFCCED46B35F71F3806C8AB5FA7020B37) `0x65195cfc598fb2fc9318a11ffaf272b641b425ff7ef32b0dc389c840b1d681b3` |
| Set the stand-in token's everyday limit to 5 with the post-quantum key | accepted | [0x40257150…](https://explore.qore.network/tx/0B70D842B668C09AFE3919012D8C333D862E470257F06BF9F105AB23D67C8B27) `0x402571507db4c581f722f2b530cc60f00bd7f9f512411f2c7bc8d44fa4197a77` |
| Pay 2 tokens with the everyday key | accepted | [0xecc4ac78…](https://explore.qore.network/tx/999DF437597D06D4969FAEDACA3AB86718D5210C2C2E7A0C08E17063613C07C4) `0xecc4ac78e092557aba9cbcf29936c069f9cbd0972c8640f24e85a6e5403465a6` |
| Pay 4 more tokens with the everyday key (3 left of the limit) | refused in the page, nothing sent | OverCap: above what the everyday key may still spend this period (asked 4 TEST, 3 TEST left) |
| Pay 10 tokens with the post-quantum key | accepted | [0x5392ca64…](https://explore.qore.network/tx/679A66B9A212EC3D276049BA80ABB0B57A53AAA6EBCC195E812CDD56B7FDD227) `0x5392ca64f1d64e578973d38e0ed7b096e70af51f7a20a92895a530fda5ca6fb4` |
| Add a second post-quantum key | accepted | [0xaad5d414…](https://explore.qore.network/tx/0D04E522F6975307AC6DDB72E17A70D429512BD6A5A4F0B79B15127636FDB7D6) `0xaad5d414d4e2d93f4a3845d763cd75eda21baefe5570d7177a77795f3fde4b9e` |
| Require 2 of 2 keys | accepted | [0x54b01a97…](https://explore.qore.network/tx/93558C32EC443D5AA0BEE6E47D245E1209FC010ABEC0C8B6511C08AAF54B8911) `0x54b01a97c057f49c5a2218cadbbf052466d6cb3c30934e95edc794a4856dd136` |
| Pay 0.05 QOR signed by both keys | accepted | [0xb305b1d6…](https://explore.qore.network/tx/B7DE6C00DC875B99A0B97A59CB9818C63B9B0A6EAD9A12FB101FE27949D21FCB) `0xb305b1d6c203870631c083edeb32211ddfcab1f1b0f5a630d2335fa72dfbd395` |
| Pay 0.05 QOR with only one of the two keys loaded | refused in the page, nothing sent | This treasury needs 2 post-quantum keys to sign and 1 is loaded. Load the other keys' backup files below. |
| Go back to 1 of 2 keys, signed by both | accepted | [0x35fd7e22…](https://explore.qore.network/tx/C831E9C3A3AF5B0419CA8638EDB35E070458BC03979B8EFC6E55713AE36AF70E) `0x35fd7e22f7cc9b5cfb88845d6f6bac8ea68b74ab927f290b7e02f30be7b9065e` |
| Treat the first key as lost: open with the second key alone and remove the first | accepted | [0x0738c69f…](https://explore.qore.network/tx/D1A6BEF7FCC85E2D67D9C02B8C0067A4C5B5A93FAD33B080DBC43E1D2ADAAF53) `0x0738c69fe8442e12618cd7f3eaaef4a36bb4c787772ecaef513a960a9c3ed33a` |
| Add a replacement key | accepted | [0xc21c75bc…](https://explore.qore.network/tx/796C69E2A0E2FD3326F6AD39CC23A6777DFDDF155A3C34F4703F03166550827D) `0xc21c75bc029ec0335c6a57dd9c6b1e1cdbada6d3dcbb5d364560778f811daa4b` |
| Open the treasury with the removed key's backup file | refused in the page, nothing sent | That file's post-quantum key is not enrolled in the treasury. It may have been removed; open the treasury with a key that is still enrolled. |
| Replace the owner with another account, by post-quantum signature | accepted | [0x867959a1…](https://explore.qore.network/tx/757D32172F26D91C4930AF79AB7E0F1BFAD690903C4E8EA2DD52738A99E0D794) `0x867959a1bb653926270c137b4f5a89f5d36f9fde911adcaebe76a30839cd7476` |
| From an account that is no longer the owner, replace the owner again | accepted | [0x73d206d1…](https://explore.qore.network/tx/339F2E4A1B6E79545CF92E1073737D99049384F2C5203C0352FD980BB2CDFDF5) `0x73d206d17062110e49ded50ea7bcf7180ecd0d1c90e445b23ab72ba0ab6a6f9e` |
| Pay 0.01 QOR with the restored owner's everyday key | accepted | [0x13f171da…](https://explore.qore.network/tx/79C339F2AB64C42E0167F04FE69FC8579E9D6DFC4AD476AD02ABACDDE2A50DCF) `0x13f171da8a41294d0626e6317c83ca57c5d039ebd1a9e64ee01d5aed3f423835` |
| Stake 20 stand-in tokens with nothing approved | refused in the page, nothing sent | CallFailed: the contract that was called refused the call (it failed on a number going out of range, for example spending more than was approved or held) |
| Call a function that always reverts | refused in the page, nothing sent | CallFailed: the contract that was called refused the call ("nope") |
| Call the treasury itself | refused in the page, nothing sent | The treasury cannot call itself. Use the actions above to change its settings. |
| Call from the treasury: approve the stand-in staking contract for 10 tokens, by post-quantum signature | accepted | [0xa4a3d03a…](https://explore.qore.network/tx/074E96B65085CB87BCF22FAE35638EA3D1DEDF009E77F4E03FD56236355751AE) `0xa4a3d03a22838290c4e655bf14d283542b01ccf47ae165310c70009248da6e8b` |
| Call from the treasury: stake 10 tokens in the stand-in staking contract, by post-quantum signature | accepted | [0x94ed857c…](https://explore.qore.network/tx/4EB555E697904C688307B28435ECE91209E228FC60BFB61C40BDC832D930D9E4) `0x94ed857cd964a906b3ac44c8b1d786b63d2ac2b7b104b9af9b3863f6d252cd07` |

16 accepted, 6 refused. After the stake, the staking contract recorded 10 tokens for the treasury.

Not shown here: a call to any real protocol, a token other than the stand-in, more than two keys signing together, keys held
in different browsers, and the QoreX extension itself.

## Walks with the real QoreX extension

Four walks of the same page were done by a separate tester with the QoreX wallet extension, on
another treasury, `0x39d04737b0855fC5DC83C0F2c6B3432f963e9677`, created through the same factory.
They are recorded here as the tester reported them. The first two walks' transaction hashes are
not listed in this file; they are in that treasury's history on Diana.

| Build | Transactions | What was done with QoreX |
| --- | --- | --- |
| `7c62031` | 15, all status 1 | A token limit, everyday and post-quantum token payments, a payment over the limit refused in the page, a token deposit, a second key, 1 to 2 keys required, a payment signed by both, a payment refused with one key loaded, back to 1, removing a lost key with the other key alone, a replacement key, and the owner replaced and restored from a session that was not the owner. About 1.9 QOR of the EVM window was used; adding a key and the two-signature payment were the largest at about 0.48M gas each. |
| `5ef19ac` | 13, all status 1 | The wallet's token balance message, minting the stand-in token to the wallet, a token deposit, both contract calls (approve, then stake 10 tokens; the staking contract recorded 10 for the treasury), a backup read back, 2 of 3 keys, and the owner replaced from a second account `0x187d80c08381058e4aa2e97a31aCCb4F687cb9d4` and back. |
| `a04bfdb` | 2, both status 1 | A new key enrolled only after its backup was read back (`0x0b462f8a5c84a67c506f276bde02b8ed947267b269e1292ebf1a3188439104d9`), an approve call from the call form (`0xedaa4a79a729dfc889562635e3e71196b2555333de591ca73933a50e9f168685`; the allowance read 10 stand-in tokens), account switching in both directions, and an account switch while QoreX was waiting on a stake call: nothing was sent, and approving the leftover QoreX window afterwards sent nothing either (both nonces unchanged after 30 seconds). |
| `1dcf2ed` | 1, status 1 | A short pass over the three changes made after the third walk: the cancel message on an account switch while QoreX was waiting, the plain rejection wording, the note after "Discard the new key", buttons disabled while an action runs, and the log cleared on a switch. All behaved as described. The stake call from the first account landed (`0x194a114d420c0b3ef2e6282aa2e2d4fb9a62619d2e86d1c9e04c91d1e3cdb384`); the staking contract then recorded 20 stand-in tokens for the treasury. |

After the second walk the treasury needs 2 of 3 keys, its owner is the first account again, and it
holds about 0.11 QOR and 84 stand-in tokens.

What the walks found, and what the page does now:

- A new key was enrolled although its backup download had not been saved. The page now enrolls a
  key only after its backup file has been loaded back.
- Switching accounts closed the treasury one way and dropped the loaded keys the other way. The
  treasury now stays open with its keys in both directions.
- QoreX shows a token deposit as a token transfer with one approval, not as an unknown contract
  call. The page's note now says that.
- An account switch while QoreX was waiting read as "rejected in the wallet", and QoreX's window
  stayed open. The page now says the action was cancelled by the switch and to close that window.
- After "Discard the new key" the log still asked for that key's backup. It now says the key was
  discarded.
- Buttons looked active while a running action ignored them, and the previous account's receipt
  stayed in the log after a switch. Buttons are now disabled while an action runs, and the log is
  cleared on a switch.

Not done with QoreX: a wallet error while a request is still pending (QoreX kept the request and
gave no error), a network change (QoreX only switches by moving to mainnet in developer mode), the
owner being changed behind the page's back before a deposit, "Stop showing" on an unreadable
token, and an account switch during the page's own steps before QoreX opens.

After the fourth walk a review of the page with a stand-in wallet (not QoreX) led to four more
changes. The fifth walk below went through them with QoreX:

- "Stop waiting" no longer unlocks the page. A request handed to the wallet cannot be taken back,
  and one that carries a post-quantum approval can be carried out by anyone for an hour. The page
  stays locked until that approval has been used, voided or has expired, and offers to void it
  with the post-quantum keys (`cancelPQ`). The lock is kept in this browser across a reload; it
  does not reach another browser or device.
- When the connected account is not the one that was connected when the keys were loaded, the
  page says so and signs nothing until that account ticks a box or the key files are loaded again.
- A wallet rejection is reported as the wallet's answer, with a reminder that approving a window
  that is still open would carry out the action.
- A call the page cannot decode is labelled unknown and possibly irreversible; `permit`,
  `transferOwnership` and `renounceOwnership` are described in words.

The fifth walk, of those four changes with QoreX: the lock after "Stop waiting", the lock after a
reload, a second action sending nothing, the other-account warning and its tick, the rejection
wording and the unknown-call label all behaved as described. One transaction, status 1: the void,
`0xdc9c567d449544c8c285ccb1cfdc605faedee46601751b42ca343d15bc1043b9`, which moved the treasury's
nonce from 28 to 29. One finding: QoreX holds one request at a time, so pressing "Void it" while
the earlier window was still open was answered with "An unknown RPC error occurred.", and the
page wrongly said the void might be waiting in QoreX. That error names no cause, so the page now
says the wallet may or may not have taken the request, that an earlier window still open is the
likely cause, and to reject or close it and press the button again if QoreX shows no other
request. It says the wallet did not take the request only when the wallet answers that one is
already pending. Either way the earlier lock stays and keeps checking the treasury.
Not walked: approving the earlier window after the void, since it had to be rejected first. The
earlier call was replayed against Diana instead: it would have passed before the void and fails
after it.

A further review with a stand-in wallet led to four changes to the lock, not walked with QoreX:

- A lock is never cleared by hand while its approval could still be carried out, and the
  device's clock plays no part. A kept lock that gives a deadline later than the page signs for is
  held to one hour past Diana's latest block. A void accepted on chain releases a lock whatever
  approval number it gives.
- When Diana cannot be read to check a locked request, the page says it is retrying and stays
  locked until Diana answers.
- A deposit left with the wallet is kept across a reload too, so a second deposit cannot be
  started while the first window may still be open.
- A locked request that reaches Diana and fails there does not release the lock: a failed
  transaction leaves its approval unused and readable by anyone. The page reads the receipt, says
  the approval is still usable until it is voided or expires, and stays locked. The same holds for
  a post-quantum action the page sent itself that is refused on chain.

The sixth walk, of that last change with QoreX on treasury `0x39d04737b0855fC5DC83C0F2c6B3432f963e9677`:
a post-quantum payment that succeeded released the lock
(`0xe99606cf62d9b88e3f1f7375a6cc83632b4e10050ffd3c2c133c9579e55058b8`), as did an everyday-key
payment (`0x5c3847e8270fb39e1e52decf668fb7fddf655d5c704fddfdf3c757a8903eee6d`). A post-quantum
payment that reverted on chain (`0x60f5b347ed1acb5d03943d2e30a32617bc9fc81f34c1dee04370d7e7f9dc5111`,
status 0) kept the page locked with the "still usable until it is voided or expires" notice, and
the void after it (`0xa56f891caecfee9ab6c588ed76837dda5213c011ff13efd9fd39ba1c2f45efcc`) released
it. One finding: when QoreX had locked itself after idling, pressing "Void it" or "Stop waiting"
was reported as "Cancelled: the wallet's account or network changed". A wallet that names no
account is now reported as that: the page says QoreX has probably locked itself, that it may or
may not have taken the request, and to unlock and check it. What stays locked is unchanged. This
new wording has not been walked with QoreX.
