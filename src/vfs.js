const KLEE_VFS_URL =
    "https://raw.githubusercontent.com/klee-books/klee/main/web/assets/vfs.js";

const MOUNT_POINT = "/klee";

const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;

const ERRNO = {
    EPERM: 63,
    ENOENT: 44,
    EIO: 29,
    EEXIST: 20,
    ENOTDIR: 54,
    EISDIR: 31,
    EINVAL: 28,
    ENOTEMPTY: 55
};

let vfsModulePromise;

async function loadVFSModule() {
    if (!vfsModulePromise) {
        vfsModulePromise = (async () => {
            const response = await fetch(KLEE_VFS_URL);

            if (!response.ok) {
                throw new Error(
                    `Failed to fetch Klee VFS: ${response.status} ${response.statusText}`
                );
            }

            const source = await response.text();
            const encoded = Buffer.from(source).toString("base64");
            const moduleURL = `data:text/javascript;base64,${encoded}`;
            const module = await import(moduleURL);

            if (typeof module.VFS !== "function") {
                throw new Error("Klee VFS module does not export VFS.");
            }

            return module;
        })().catch(error => {
            vfsModulePromise = null;
            throw error;
        });
    }

    return vfsModulePromise;
}

export async function createVFS() {
    const { VFS } = await loadVFSModule();
    return new VFS();
}

function errnoFor(error) {
    const message = error?.message ?? String(error);

    if (message.startsWith("No such file or directory")) {
        return ERRNO.ENOENT;
    }
    if (message.startsWith("Not a directory")) {
        return ERRNO.ENOTDIR;
    }
    if (
        message.startsWith("Not a regular file") ||
        message.startsWith("Is a directory")
    ) {
        return ERRNO.EISDIR;
    }
    if (message.startsWith("File exists")) {
        return ERRNO.EEXIST;
    }
    if (message.startsWith("Directory not empty")) {
        return ERRNO.ENOTEMPTY;
    }
    if (message.startsWith("Cannot")) {
        return ERRNO.EPERM;
    }
    if (message.startsWith("Invalid")) {
        return ERRNO.EINVAL;
    }

    return ERRNO.EIO;
}

function wrap(FS, operation) {
    try {
        return operation();
    } catch (error) {
        if (error instanceof FS.ErrnoError) {
            throw error;
        }

        throw new FS.ErrnoError(errnoFor(error));
    }
}

function timestampToDate(timestamp) {
    return new Date(Number(timestamp / 1_000_000n));
}

function dateToTimestamp(date) {
    const milliseconds = date instanceof Date
        ? date.getTime()
        : Number(date);

    return BigInt(milliseconds) * 1_000_000n;
}

export function mountVFS(FS, vfs, mountPoint = MOUNT_POINT) {
    let rootNode;

    function nodePath(node) {
        if (node === rootNode) {
            return ".";
        }

        const parts = [];

        while (node && node !== rootNode) {
            parts.unshift(node.name);
            node = node.parent;
        }

        return parts.join("/");
    }

    function modeFor(entry) {
        const type = entry.type === "directory" ? S_IFDIR : S_IFREG;
        return type | (entry.mode & 0o7777);
    }

    function makeNode(parent, name, path) {
        const entry = vfs.requireEntry(path);
        const node = FS.createNode(parent, name, modeFor(entry), 0);

        node.node_ops = entry.type === "directory"
            ? directoryNodeOps
            : fileNodeOps;

        node.stream_ops = entry.type === "directory"
            ? directoryStreamOps
            : fileStreamOps;

        node.atime = timestampToDate(entry.atime);
        node.mtime = timestampToDate(entry.mtime);
        node.ctime = timestampToDate(entry.ctime);

        if (entry.type === "directory") {
            node.contents = {};
        }

        if (parent) {
            parent.contents[name] = node;
        }

        return node;
    }

    function getStat(node) {
        const stat = vfs.stat(nodePath(node));

        return {
            dev: 1,
            ino: 1,
            mode: modeFor(vfs.requireEntry(nodePath(node))),
            nlink: stat.nlink,
            uid: stat.uid,
            gid: stat.gid,
            rdev: 0,
            size: stat.type === "directory" ? 4096 : stat.size,
            atime: timestampToDate(stat.atime),
            mtime: timestampToDate(stat.mtime),
            ctime: timestampToDate(stat.ctime),
            blksize: 4096,
            blocks: Math.ceil(stat.size / 512)
        };
    }

    function setStat(node, attributes) {
        const path = nodePath(node);
        const entry = vfs.requireEntry(path);

        if (attributes.mode !== undefined) {
            entry.mode = attributes.mode & 0o7777;
            node.mode = modeFor(entry);
        }

        if (attributes.atime !== undefined) {
            entry.atime = dateToTimestamp(attributes.atime);
            node.atime = timestampToDate(entry.atime);
        }

        if (attributes.mtime !== undefined) {
            entry.mtime = dateToTimestamp(attributes.mtime);
            node.mtime = timestampToDate(entry.mtime);
        }

        if (attributes.ctime !== undefined) {
            entry.ctime = dateToTimestamp(attributes.ctime);
            node.ctime = timestampToDate(entry.ctime);
        }

        if (attributes.size !== undefined && entry.type === "file") {
            const size = attributes.size;

            if (!Number.isInteger(size) || size < 0) {
                throw new FS.ErrnoError(ERRNO.EINVAL);
            }

            const data = new Uint8Array(size);
            data.set(entry.data.subarray(0, size));
            entry.data = data;
        }
    }

    function lookup(parent, name) {
        return wrap(FS, () => {
            const path = vfs.normalize(
                parent === rootNode
                    ? name
                    : `${nodePath(parent)}/${name}`
            );

            return makeNode(parent, name, path);
        });
    }

    function mknod(parent, name, mode) {
        return wrap(FS, () => {
            const path = vfs.normalize(
                parent === rootNode
                    ? name
                    : `${nodePath(parent)}/${name}`
            );

            if (FS.isDir(mode)) {
                vfs.mkdir(path, mode & 0o7777);
            } else {
                vfs.writeFile(path, new Uint8Array(0), mode & 0o7777);
            }

            return makeNode(parent, name, path);
        });
    }

    const directoryNodeOps = {
        getattr: getStat,
        setattr: setStat,
        lookup,
        mknod,

        rename(oldNode, newDirectory, newName) {
            return wrap(FS, () => {
                const oldPath = nodePath(oldNode);
                const newPath = vfs.normalize(
                    newDirectory === rootNode
                        ? newName
                        : `${nodePath(newDirectory)}/${newName}`
                );

                vfs.rename(oldPath, newPath);

                delete oldNode.parent.contents[oldNode.name];

                oldNode.name = newName;
                oldNode.parent = newDirectory;
                newDirectory.contents[newName] = oldNode;
            });
        },

        unlink(parent, name) {
            return wrap(FS, () => {
                const path = vfs.normalize(
                    parent === rootNode
                        ? name
                        : `${nodePath(parent)}/${name}`
                );

                vfs.deleteFile(path);
                delete parent.contents[name];
            });
        },

        rmdir(parent, name) {
            return wrap(FS, () => {
                const path = vfs.normalize(
                    parent === rootNode
                        ? name
                        : `${nodePath(parent)}/${name}`
                );

                vfs.deleteDirectory(path);
                delete parent.contents[name];
            });
        },

        readdir(node) {
            return wrap(FS, () => {
                const path = nodePath(node);

                return [
                    ".",
                    "..",
                    ...vfs.getDirectoryNames(path).map(name => vfs.basename(name)),
                    ...vfs.getFilenames(path).map(name => vfs.basename(name))
                ];
            });
        }
    };

    const fileNodeOps = {
        getattr: getStat,
        setattr: setStat
    };

    const directoryStreamOps = {
        llseek(stream, offset, whence) {
            let position;

            if (whence === 0) {
                position = offset;
            } else if (whence === 1) {
                position = stream.position + offset;
            } else {
                throw new FS.ErrnoError(ERRNO.EINVAL);
            }

            if (position < 0) {
                throw new FS.ErrnoError(ERRNO.EINVAL);
            }

            stream.position = position;
            return position;
        }
    };

    const fileStreamOps = {
        llseek(stream, offset, whence) {
            const size = vfs.stat(nodePath(stream.node)).size;

            let position;

            if (whence === 0) {
                position = offset;
            } else if (whence === 1) {
                position = stream.position + offset;
            } else if (whence === 2) {
                position = size + offset;
            } else {
                throw new FS.ErrnoError(ERRNO.EINVAL);
            }

            if (position < 0) {
                throw new FS.ErrnoError(ERRNO.EINVAL);
            }

            stream.position = position;
            return position;
        },

        read(stream, buffer, offset, length, position) {
            return wrap(FS, () => {
                const data = vfs.readFile(nodePath(stream.node));
                const available = Math.max(0, data.length - position);
                const count = Math.min(length, available);

                buffer.set(data.subarray(position, position + count), offset);

                return count;
            });
        },

        write(stream, buffer, offset, length, position) {
            return wrap(FS, () => {
                const path = nodePath(stream.node);
                const entry = vfs.requireEntry(path);
                const end = position + length;

                if (end > entry.data.length) {
                    const resized = new Uint8Array(end);
                    resized.set(entry.data);
                    entry.data = resized;
                }

                entry.data.set(
                    buffer.subarray(offset, offset + length),
                    position
                );

                const timestamp = BigInt(Date.now()) * 1_000_000n;
                entry.mtime = timestamp;
                entry.ctime = timestamp;

                vfs.touchDirectory(vfs.parentPath(path));

                return length;
            });
        }
    };

    const filesystem = {
        mount() {
            const node = FS.createNode(
                null,
                "/",
                S_IFDIR | 0o777,
                0
            );

            node.node_ops = directoryNodeOps;
            node.stream_ops = directoryStreamOps;
            node.contents = {};

            const timestamp = new Date();
            node.atime = timestamp;
            node.mtime = timestamp;
            node.ctime = timestamp;

            return node;
        }
    };

    try {
        FS.lookupPath(mountPoint);
    } catch (error) {
        if (!(error instanceof FS.ErrnoError) || error.errno !== ERRNO.ENOENT) {
            throw error;
        }

        FS.mkdir(mountPoint);
    }

    rootNode = FS.mount(filesystem, {}, mountPoint);

    return rootNode;
}