import { EventEmitter } from "events";
import fs from "fs/promises";
import path from "path";

// Scanner class for recursive directory traversal and statistics collection
class Scanner extends EventEmitter {
  constructor() {
    super();
    this.files = [];
    this.stats = {
      totalFiles: 0,
      totalSize: 0,
      byType: new Map(),
      byAge: {
        last7Days: 0,
        last30Days: 0,
        older90Days: 0,
      },
      allFiles: [],
    };
  }

  // Recursively scan directory for files
  async scan(dirPath) {
    try {
      await this.scanDirectory(dirPath, dirPath);

      // Emit completion with final statistics
      this.emit("scan-complete", this.getStatistics());
      return this.getStatistics();
    } catch (err) {
      this.emit("error", err);
      throw err;
    }
  }

  // Helper method for recursive directory scanning
  async scanDirectory(rootPath, currentPath) {
    try {
      const entries = await fs.readdir(currentPath, { withFileTypes: true });

      for (const entry of entries) {
        const fullPath = path.join(currentPath, entry.name);

        try {
          if (entry.isFile()) {
            const fileStats = await fs.stat(fullPath);
            const fileData = {
              path: fullPath,
              name: entry.name,
              size: fileStats.size,
              mtime: fileStats.mtime,
              extension:
                path.extname(entry.name).toLowerCase() || "(no extension)",
            };

            this.processFile(fileData);

            // Emit progress update
            this.emit("file-found", {
              current: this.stats.totalFiles,
              total: this.stats.totalFiles,
            });
          } else if (entry.isDirectory()) {
            // Recursively scan subdirectory
            await this.scanDirectory(rootPath, fullPath);
          }
        } catch (err) {
          // Silently skip files that cannot be accessed
          if (err.code !== "EACCES" && err.code !== "ENOENT") {
            console.error(`⚠️  Warning: Could not access ${fullPath}`);
          }
        }
      }
    } catch (err) {
      // Emit error event for parent to handle
      if (err.code === "EACCES") {
        this.emit("error", {
          code: err.code,
          message: `Permission denied: ${currentPath}`,
        });
      } else if (err.code === "ENOENT") {
        this.emit("error", {
          code: err.code,
          message: `Directory not found: ${currentPath}`,
        });
      } else {
        this.emit("error", {
          code: err.code,
          message: `Could not read directory: ${err.message}`,
        });
      }
    }
  }

  // Process individual file and update statistics
  processFile(fileData) {
    this.files.push(fileData);
    this.stats.totalFiles++;
    this.stats.totalSize += fileData.size;
    this.stats.allFiles.push(fileData);

    // Group by file type
    const ext = fileData.extension;
    if (!this.stats.byType.has(ext)) {
      this.stats.byType.set(ext, { count: 0, totalSize: 0 });
    }
    const typeStats = this.stats.byType.get(ext);
    typeStats.count++;
    typeStats.totalSize += fileData.size;

    // Categorize by age
    const daysSinceModification = this.getDaysSinceModification(fileData.mtime);
    if (daysSinceModification <= 7) {
      this.stats.byAge.last7Days++;
    } else if (daysSinceModification <= 30) {
      this.stats.byAge.last30Days++;
    } else if (daysSinceModification > 90) {
      this.stats.byAge.older90Days++;
    }
  }

  // Calculate days since file modification
  getDaysSinceModification(mtime) {
    const now = new Date();
    const diffInMs = now - mtime;
    return Math.floor(diffInMs / (1000 * 60 * 60 * 24));
  }

  // Get formatted statistics
  getStatistics() {
    const sortedBySize = [...this.stats.allFiles].sort(
      (a, b) => b.size - a.size
    );
    const sortedByDate = [...this.stats.allFiles].sort(
      (a, b) => a.mtime - b.mtime
    );

    return {
      totalFiles: this.stats.totalFiles,
      totalSize: this.stats.totalSize,
      byType: this.stats.byType,
      byAge: this.stats.byAge,
      topFiles: sortedBySize.slice(0, 3),
      oldestFile: sortedByDate[0] || null,
    };
  }
}

export default Scanner;
