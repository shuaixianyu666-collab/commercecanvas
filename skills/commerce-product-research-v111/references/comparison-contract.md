# 竞品对比接口

使用固定的 Amazon Reviews 2023 历史样本。比较由请求指定，工具不扩展商品范围。

## 请求

python3 scripts/compare_products.py --request-file assets/example-compare-request.json

也可通过标准输入传入 JSON。请求仅接受 product_ids 数组，包含 2–3 个不同 ID。去掉首尾空白、转成大写后检查重复。ID 只能包含 10 位 ASCII 字母或数字。文件为 UTF-8 JSON，最大 16 KiB。

## 响应

| status | 进程退出码 | 如何处理 |
| --- | --- | --- |
| ok | 0 | 按请求顺序读取 data.products，各商品附原数据文件及行号。 |
| insufficient_data | 0 | 检查 missing_product_ids 与 unconfirmed_products。未覆盖、已排除或品类待核实的商品不会进入对比结果。 |
| error | 2 或 3 | 2 为 INVALID_INPUT，3 为 DATASET_UNAVAILABLE。查看 error.code 和 error.message。 |

schema_version 为响应协议版本，skill_version 为包内代码版本，provenance.snapshot_id 为数据版本。三者独立。

price 为历史标价，可为 null。price_basis 为 single_item、whole_set、sale_unit_unconfirmed 或 unavailable。不同销售单位的标价只能并列展示，不换算单价。source 记录数据集、原文件和行号。quality_flags 是清洗标记，warnings 还标明销售件数、风格或关键证据缺失。空的证据数组表示该维度未确认。

## 验收样例

| product_ids | 预期 |
| --- | --- |
| B09Z2CNHCS、B0982NMFNY | ok。分别为 32.99 USD（2 件整套，第 6395 行）、17.99 USD（件数未确认，第 2797 行）。 |
| B09Z2CNHCS、B09FPPKWRV | ok。第二款历史标价缺失，price 为 null。 |
| B09Z2CNHCS、AAAAAAAAAA | insufficient_data。列出未收录 ID，缺失记录不参与对比。 |
| B09Z2CNHCS、B0B513Z82M | insufficient_data。第二款清洗时已排除。 |
| B09Z2CNHCS、b09z2cnhcs | error / INVALID_INPUT。规范化后为重复 ID。 |
