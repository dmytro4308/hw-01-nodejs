import { EventEmitter } from "events";
import crypto from "crypto";
import fs from "fs";
import fsPromises from "fs/promises";
import path from "path";

// DuplicateFinder class for finding duplicate files based on SHA-256 hash
// Extends EventEmitter to emit progress and completion events
class DuplicateFinder extends EventEmitter {
  constructor() {
    super();
    this.fileHashes = new Map();
    this.duplicateGroups = [];
    this.totalWastedSpace = 0;
  }

  // Main method to find duplicates in directory
  async findDuplicates(dirPath) {
    try {
      // Collect all files in directory
      const allFiles = await this.collectAllFiles(dirPath);

      // Calculate hash for each file
      await this.calculateHashes(allFiles);

      // Group files by hash
      this.groupByHash();

      // Filter only duplicate groups
      this.filterDuplicateGroups();

      // Emit completion with results
      this.emit("duplicates-found", this.getDuplicateResults());
      return this.getDuplicateResults();
    } catch (err) {
      this.emit("error", err);
      throw err;
    }
  }

  // Recursively collect all files from directory
  async collectAllFiles(dirPath) {
    const files = [];

    try {
      await this.scanDirectory(dirPath, files);
    } catch (err) {
      if (err.code === "EACCES") {
        this.emit("error", {
          code: err.code,
          message: `Permission denied: ${dirPath}`,
        });
      } else if (err.code === "ENOENT") {
        this.emit("error", {
          code: err.code,
          message: `Directory not found: ${dirPath}`,
        });
      } else {
        this.emit("error", {
          code: err.code,
          message: `Could not read directory: ${err.message}`,
        });
      }
    }

    return files;
  }

  // Helper method for recursive directory scanning
  async scanDirectory(currentPath, filesList) {
    try {
      const entries = await fsPromises.readdir(currentPath, {
        withFileTypes: true,
      });

      for (const entry of entries) {
        const fullPath = path.join(currentPath, entry.name);

        try {
          if (entry.isFile()) {
            filesList.push(fullPath);
          } else if (entry.isDirectory()) {
            // Recursively scan subdirectory
            await this.scanDirectory(fullPath, filesList);
          }
        } catch (err) {
          // Silently skip files that cannot be accessed
          if (err.code !== "EACCES" && err.code !== "ENOENT") {
            console.error(`⚠️  Warning: Could not access ${fullPath}`);
          }
        }
      }
    } catch (err) {
      throw err;
    }
  }

  // Calculate SHA-256 hash for all files
  async calculateHashes(files) {
    const total = files.length;

    for (let i = 0; i < files.length; i++) {
      const filePath = files[i];

      try {
        // Get file size
        const stats = await fsPromises.stat(filePath);

        // Calculate hash using stream
        const hash = await this.calculateFileHash(filePath);

        // Store file info with hash
        this.fileHashes.set(filePath, {
          hash,
          size: stats.size,
        });

        // Emit progress update
        this.emit("file-processed", {
          current: i + 1,
          total: total,
        });
      } catch (err) {
        // Skip files that cannot be read
        if (err.code !== "EACCES" && err.code !== "ENOENT") {
          console.error(`⚠️  Warning: Could not hash ${filePath}`);
        }
      }
    }
  }

  // Calculate SHA-256 hash for a single file using stream
  calculateFileHash(filePath) {
    return new Promise((resolve, reject) => {
      const hash = crypto.createHash("sha256");
      const stream = fs.createReadStream(filePath);

      // Update hash with each chunk of data
      stream.on("data", (chunk) => {
        hash.update(chunk);
      });

      // Return final hash when stream ends
      stream.on("end", () => {
        resolve(hash.digest("hex"));
      });

      // Handle errors during stream reading
      stream.on("error", (err) => {
        if (err.code === "EACCES") {
          reject(new Error(`Permission denied: ${filePath}`));
        } else if (err.code === "ENOENT") {
          reject(new Error(`File not found: ${filePath}`));
        } else {
          reject(err);
        }
      });
    });
  }

  // Group files by their hash value
  groupByHash() {
    const hashMap = new Map();

    // Iterate through all files and group by hash
    for (const [filePath, fileInfo] of this.fileHashes.entries()) {
      const hash = fileInfo.hash;

      if (!hashMap.has(hash)) {
        hashMap.set(hash, []);
      }

      hashMap.get(hash).push({
        path: filePath,
        size: fileInfo.size,
      });
    }

    // Store grouped data
    this.fileHashes = hashMap;
  }

  // Filter only groups with duplicates (more than 1 file)
  filterDuplicateGroups() {
    this.duplicateGroups = [];
    this.totalWastedSpace = 0;

    // Iterate through hash groups
    for (const [hash, files] of this.fileHashes.entries()) {
      // Only include groups with more than 1 file
      if (files.length > 1) {
        // Calculate wasted space: size * (count - 1)
        const fileSize = files[0].size;
        const wastedSpace = fileSize * (files.length - 1);

        this.duplicateGroups.push({
          hash,
          files,
          fileSize,
          wastedSpace,
          count: files.length,
        });

        this.totalWastedSpace += wastedSpace;
      }
    }

    // Sort by wasted space (descending)
    this.duplicateGroups.sort((a, b) => b.wastedSpace - a.wastedSpace);
  }

  // Get formatted duplicate results
  getDuplicateResults() {
    return {
      groupCount: this.duplicateGroups.length,
      totalWastedSpace: this.totalWastedSpace,
      groups: this.duplicateGroups,
    };
  }
}

export default DuplicateFinder;
