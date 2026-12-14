-- What a folder holds, as its owner and members put it, in Markdown; '' for none (docs/design.md#文件夹).
ALTER TABLE folders ADD COLUMN description TEXT NOT NULL DEFAULT '';
