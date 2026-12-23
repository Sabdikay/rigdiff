# Synthetic GitHub issues. The escaped characters must round-trip unchanged.
{format:"rigdiff-task-v1", level:"starter", files:["a"], checks:["b"], acceptance:["a\r\nb"]} as $task
| ("```json\n" + ($task | tojson) + "\n```") as $block
| {state:"open", user:{login:"Sabdikay"}, labels:[{name:"help wanted"}], assignees:[], body:$block} as $base
| [
    {number:1},
    {number:2, body:($block | gsub("\n"; "\r\n"))},
    {number:3, body:($block + "\n" + $block)},
    {number:4, body:("```json\nbad\n```\n```json\n{}\n```\n" + $block)},
    {number:5, state:"closed"},
    {number:6, assignees:[{}]},
    {number:7, user:{login:"other"}},
    {number:8, labels:[]},
    {number:9, pull_request:{}}
  ] | map($base + .)
