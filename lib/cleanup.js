import { EventEmitter } from "events";
import fsPromises from "fs/promises";
import path from "path";

// Cleanup class for finding and deleting old files
// Extends EventEmitter to emit progress and completion events
class Cleanup extends EventEmitter {
  constructor() {
    super();
    this.oldFiles = [];
    this.totalSize = 0;
    this.deletedCount = 0;
    this.deletedSize = 0;
  }

  // Main method to find and optionally delete old files
  async cleanup(dirPath, olderThanDays, confirmDelete = false) {
    try {
      // Collect all files in directory
      const allFiles = await this.collectAllFiles(dirPath);

      // Filter files older than threshold
      await this.findOldFiles(allFiles, olderThanDays);

      // Sort by modification time (oldest first)
      this.oldFiles.sort((a, b) => a.mtime.getTime() - b.mtime.getTime());

      if (this.oldFiles.length === 0) {
        this.emit("cleanup-complete", {
          foundFiles: 0,
          deletedFiles: 0,
          totalSize: 0,
          dryRun: !confirmDelete,
        });
        return this.getCleanupResults();
      }

      // Calculate total wasted space
      this.totalSize = this.oldFiles.reduce((sum, file) => sum + file.size, 0);

      // Emit files found
      this.emit("files-found", {
        count: this.oldFiles.length,
        totalSize: this.totalSize,
        dryRun: !confirmDelete,
      });

      // Delete files if confirmed
      if (confirmDelete) {
        await this.deleteFiles();
      }

      // Emit completion
      this.emit("cleanup-complete", this.getCleanupResults());
      return this.getCleanupResults();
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
      throw err;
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
          if (err.code !== "EACCES" && err.code !== "ENOENT") {
            console.error(`⚠️  Warning: Could not access ${fullPath}`);
          }
        }
      }
    } catch (err) {
      throw err;
    }
  }

  // Find files older than specified number of days
  async findOldFiles(files, olderThanDays) {
    const now = Date.now();
    const thresholdMs = olderThanDays * 24 * 60 * 60 * 1000;

    for (const filePath of files) {
      try {
        const stats = await fsPromises.stat(filePath);
        const fileAge = now - stats.mtime.getTime();

        if (fileAge > thresholdMs) {
          this.oldFiles.push({
            path: filePath,
            size: stats.size,
            mtime: stats.mtime,
            daysOld: Math.floor(fileAge / (24 * 60 * 60 * 1000)),
          });
        }
      } catch (err) {
        if (err.code !== "EACCES" && err.code !== "ENOENT") {
          console.error(`⚠️  Warning: Could not stat ${filePath}`);
        }
      }
    }
  }

  // Delete all old files
  async deleteFiles() {
    for (let i = 0; i < this.oldFiles.length; i++) {
      const file = this.oldFiles[i];

      try {
        // Delete the file
        await fsPromises.unlink(file.path);

        this.deletedCount++;
        this.deletedSize += file.size;

        // Emit progress update
        this.emit("file-deleted", {
          current: i + 1,
          total: this.oldFiles.length,
          fileName: path.basename(file.path),
        });
      } catch (err) {
        if (err.code === "EACCES") {
          console.error(`⚠️  Warning: Permission denied - ${file.path}`);
        } else if (err.code === "ENOENT") {
          console.error(`⚠️  Warning: File not found - ${file.path}`);
        } else {
          console.error(`⚠️  Warning: Could not delete ${file.path}`);
        }
        this.emit("delete-error", {
          file: file.path,
          error: err.message,
        });
      }
    }
  }

  // Format file date for display
  formatDate(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }

  // Get cleanup results
  getCleanupResults() {
    return {
      foundFiles: this.oldFiles.length,
      deletedFiles: this.deletedCount,
      totalSize: this.totalSize,
      deletedSize: this.deletedSize,
      files: this.oldFiles,
      dryRun: true, // Will be set appropriately by caller
    };
  }
}

export default Cleanup;
