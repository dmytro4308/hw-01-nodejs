import path from "path";
import process from "process";
import fs from "fs/promises";
import Scanner from "./lib/scanner.js";
import DuplicateFinder from "./lib/duplicates.js";
import Organizer from "./lib/organizer.js";
import Cleanup from "./lib/cleanup.js";

// Format bytes to human-readable format (B, KB, MB, GB, TB)
function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return Math.round((bytes / Math.pow(k, i)) * 100) / 100 + " " + sizes[i];
}

// Create progress bar with fill and remaining indicators
function createProgressBar(current, total) {
  const barLength = 20;
  const filledLength = Math.round((current / total) * barLength);
  const bar = "█".repeat(filledLength) + "░".repeat(barLength - filledLength);
  return `${bar} ${current}/${total} files`;
}

// Display cleanup results with file list and summary
function displayCleanupResults(dirPath, results, dryRun) {
  console.log(`\n🧹 Cleanup: ${dirPath}`);
  console.log(
    `Looking for files older than ${results.olderThanDays} days...\n`
  );
  console.log(`Found ${results.foundFiles} files to delete:\n`);
  console.log("━".repeat(50));

  if (results.foundFiles === 0) {
    console.log("No old files found!");
    console.log("━".repeat(50) + "\n");
    return;
  }

  // Display first 10 files and summary
  const filesToShow = Math.min(10, results.files.length);

  for (let i = 0; i < filesToShow; i++) {
    const file = results.files[i];
    const fileName = path.basename(file.path);
    const modifiedDate = file.mtime.toISOString().split("T")[0];

    console.log(`\n${fileName}`);
    console.log(`  Size: ${formatBytes(file.size)}`);
    console.log(`  Modified: ${file.daysOld} days ago (${modifiedDate})`);
  }

  if (results.foundFiles > filesToShow) {
    console.log(`\n... (${results.foundFiles - filesToShow} more files)`);
  }

  console.log("\n" + "━".repeat(50));
  console.log(
    `\nTotal: ${results.foundFiles} files (${formatBytes(results.totalSize)})`
  );

  if (dryRun) {
    console.log("\n⚠️  DRY RUN MODE: No files were deleted.");
    console.log("To actually delete these files, run with --confirm flag.\n");
  }
}

// Display organize results with category summary
function displayOrganizeResults(sourceDir, targetDir, results) {
  console.log(`\n📦 Organizing: ${sourceDir}`);
  console.log(`Target: ${targetDir}\n`);
  console.log("Summary:");

  // Display statistics for each category
  Object.entries(results.categories).forEach(([category, stats]) => {
    if (stats.count > 0) {
      const categoryPath = path.join(targetDir, category);
      console.log(
        `  ${category.padEnd(12)} ${String(stats.count).padStart(
          3
        )} files → ${categoryPath}/`
      );
    }
  });

  console.log(
    `\nTotal copied: ${results.totalFiles} files (${formatBytes(
      results.totalSize
    )})\n`
  );
}

// Display duplicate findings with grouped results
function displayDuplicates(dirPath, results) {
  console.log(`\n🔍 Searching for duplicates in: ${dirPath}`);
  console.log(
    `\nFound ${results.groupCount} duplicate groups (${formatBytes(
      results.totalWastedSpace
    )} wasted):\n`
  );
  console.log("━".repeat(50));

  if (results.groupCount === 0) {
    console.log("No duplicates found!");
    console.log("━".repeat(50) + "\n");
    return;
  }

  // Display each duplicate group
  results.groups.forEach((group, index) => {
    console.log(
      `\nGroup ${index + 1} (${group.count} copies, ${formatBytes(
        group.fileSize
      )} each):`
    );
    console.log(`  SHA-256: ${group.hash.substring(0, 16)}...\n`);

    // List all files in this group
    group.files.forEach((file) => {
      console.log(`  📄 ${file.path}`);
    });

    console.log(`\n  Wasted space: ${formatBytes(group.wastedSpace)}`);
    console.log("\n" + "━".repeat(50));
  });

  console.log(
    `\n💾 Total wasted space: ${formatBytes(results.totalWastedSpace)}\n`
  );
}

// Display scan results
function displayResults(dirPath, stats) {
  console.log(`\n📂 Scanning: ${dirPath}`);
  console.log(`\n📊 Scan Results:`);
  console.log("━".repeat(50));

  // Total statistics
  console.log(`Total files: ${stats.totalFiles}`);
  console.log(`Total size: ${formatBytes(stats.totalSize)}\n`);

  // By file type
  console.log("By File Type:");
  const typeEntries = Array.from(stats.byType.entries()).sort(
    (a, b) => b[1].totalSize - a[1].totalSize
  );

  typeEntries.forEach(([ext, data]) => {
    console.log(
      `  ${ext.padEnd(8)} ${String(data.count).padStart(
        3
      )} files   ${formatBytes(data.totalSize).padStart(10)}`
    );
  });

  // File age distribution
  console.log("\nFile Age:");
  console.log(`  Last 7 days:    ${stats.byAge.last7Days} files`);
  console.log(`  Last 30 days:   ${stats.byAge.last30Days} files`);
  console.log(`  Older than 90:  ${stats.byAge.older90Days} files`);

  // Top 3 largest files
  console.log("\nLargest files:");
  stats.topFiles.forEach((file, idx) => {
    const fileName = path.basename(file.path);
    console.log(
      `  ${idx + 1}. ${fileName.padEnd(30)} ${formatBytes(file.size).padStart(
        12
      )}`
    );
  });

  // Oldest file
  if (stats.oldestFile) {
    const daysSince = Math.floor(
      (new Date() - stats.oldestFile.mtime) / (1000 * 60 * 60 * 24)
    );
    const fileName = path.basename(stats.oldestFile.path);
    console.log(`\nOldest file: ${fileName} (modified ${daysSince} days ago)`);
  }

  console.log("\n" + "━".repeat(50) + "\n");
}

// Parse command line arguments for cleanup command
function parseCleanupArgs() {
  const args = {
    directory: process.argv[3],
    olderThanDays: 90,
    confirm: false,
  };

  // Parse optional arguments
  for (let i = 4; i < process.argv.length; i++) {
    if (process.argv[i] === "--older-than" && i + 1 < process.argv.length) {
      args.olderThanDays = parseInt(process.argv[i + 1], 10);
      i++;
    } else if (process.argv[i] === "--confirm") {
      args.confirm = true;
    }
  }

  return args;
}

// Handle cleanup command execution
async function handleCleanup() {
  const args = parseCleanupArgs();

  // Validate input arguments
  if (!args.directory) {
    console.error("❌ Error: No directory path specified");
    console.log(
      "Usage: node file-organizer.js cleanup /path/to/directory --older-than 90 [--confirm]"
    );
    process.exit(1);
  }

  if (isNaN(args.olderThanDays) || args.olderThanDays < 0) {
    console.error("❌ Error: --older-than value must be a positive number");
    process.exit(1);
  }

  const dirPath = path.resolve(args.directory);

  try {
    // Verify directory exists and is accessible
    const stats = await fs.stat(dirPath);
    if (!stats.isDirectory()) {
      console.error(`❌ Error: Path is not a directory: ${dirPath}`);
      process.exit(1);
    }

    const cleanup = new Cleanup();

    // Handle files found
    cleanup.on("files-found", (data) => {
      // Results will be displayed after cleanup finishes
    });

    // Handle individual file deletion
    cleanup.on("file-deleted", (progress) => {
      process.stdout.write(
        `\rDeleting... ${createProgressBar(progress.current, progress.total)}`
      );
    });

    // Handle deletion errors
    cleanup.on("delete-error", (errorInfo) => {
      if (errorInfo) {
        console.error(
          `\n⚠️  Error deleting ${path.basename(errorInfo.file)}: ${
            errorInfo.error
          }`
        );
      }
    });

    // Handle cleanup completion
    cleanup.on("cleanup-complete", (results) => {
      process.stdout.write("\r");

      // Create results object with olderThanDays for display
      const displayResults = {
        ...results,
        olderThanDays: args.olderThanDays,
      };

      displayCleanupResults(dirPath, displayResults, !args.confirm);

      if (args.confirm && results.deletedFiles > 0) {
        console.log(`✅ Cleanup complete!`);
        console.log(
          `Deleted: ${results.deletedFiles} files (${formatBytes(
            results.deletedSize
          )} freed)\n`
        );
      }
    });

    // Handle errors emitted by cleanup
    cleanup.on("error", (errorInfo) => {
      console.error(`\n❌ ${errorInfo.message}`);
    });

    // Show warning before deletion
    if (args.confirm) {
      const cleanup2 = new Cleanup();
      const tempFiles = await cleanup2.collectAllFiles(dirPath);
      await cleanup2.findOldFiles(tempFiles, args.olderThanDays);

      if (cleanup2.oldFiles.length > 0) {
        const totalSize = cleanup2.oldFiles.reduce((sum, f) => sum + f.size, 0);
        console.log(
          `\n⚠️  DELETING ${cleanup2.oldFiles.length} files (${formatBytes(
            totalSize
          )}). This action cannot be undone!\n`
        );
      }
    }

    // Start the cleanup process
    await cleanup.cleanup(dirPath, args.olderThanDays, args.confirm);
  } catch (err) {
    // Handle different types of file system errors with user-friendly messages
    if (err.code === "ENOENT") {
      console.error(`❌ Error: Directory not found: ${dirPath}`);
    } else if (err.code === "EACCES") {
      console.error(`❌ Error: Permission denied: ${dirPath}`);
    } else if (err.code === "ENOTDIR") {
      console.error(`❌ Error: Path is not a directory: ${dirPath}`);
    } else {
      console.error(`❌ Unexpected error: ${err.message}`);
    }
    process.exit(1);
  }
}

// Handle organize command execution
async function handleOrganize() {
  const sourceDir = process.argv[3];
  let targetDir = process.argv[4];

  // Validate input arguments
  if (!sourceDir) {
    console.error("❌ Error: No source directory specified");
    console.log(
      "Usage: node file-organizer.js organize /source/directory /target/directory"
    );
    process.exit(1);
  }

  if (!targetDir) {
    console.error("❌ Error: No target directory specified");
    console.log(
      "Usage: node file-organizer.js organize /source/directory /target/directory"
    );
    process.exit(1);
  }

  const sourcePath = path.resolve(sourceDir);
  const targetPath = path.resolve(targetDir);

  try {
    // Verify source directory exists and is accessible
    const sourceStats = await fs.stat(sourcePath);
    if (!sourceStats.isDirectory()) {
      console.error(`❌ Error: Source path is not a directory: ${sourcePath}`);
      process.exit(1);
    }

    // Check if source and target are the same
    if (sourcePath === targetPath) {
      console.error(
        "❌ Error: Source and target directories cannot be the same"
      );
      process.exit(1);
    }

    const organizer = new Organizer();

    // Handle folder creation start
    organizer.on("folders-start", (data) => {
      console.log("\nCreating folders...");
    });

    // Handle individual folder creation
    organizer.on("folder-created", (data) => {
      console.log(`  ✓ ${data.category}/`);
    });

    // Handle folder creation complete
    organizer.on("folders-complete", () => {
      console.log("");
    });

    // Handle copy start
    organizer.on("copy-start", (data) => {
      console.log(`Copying files... `);
    });

    // Handle progress updates during copying
    organizer.on("file-copied", (progress) => {
      process.stdout.write(
        `\rCopying files... ${createProgressBar(
          progress.current,
          progress.total
        )}`
      );
    });

    // Handle successful organization completion
    organizer.on("organize-complete", (results) => {
      process.stdout.write("\r");
      console.log("Copying files... ✓ Complete\n");
      console.log("✅ Organization complete!\n");
      displayOrganizeResults(sourcePath, targetPath, results);
    });

    // Handle errors emitted by organizer
    organizer.on("error", (errorInfo) => {
      console.error(`\n❌ ${errorInfo.message}`);
    });

    // Handle copy errors
    organizer.on("copy-error", (errorInfo) => {
      if (errorInfo) {
        console.error(
          `\n⚠️  Error copying ${errorInfo.file}: ${errorInfo.error}`
        );
      }
    });

    // Start the organization process
    await organizer.organize(sourcePath, targetPath);
  } catch (err) {
    // Handle different types of file system errors with user-friendly messages
    if (err.code === "ENOENT") {
      console.error(`❌ Error: Directory not found: ${sourcePath}`);
    } else if (err.code === "EACCES") {
      console.error(`❌ Error: Permission denied: ${sourcePath}`);
    } else if (err.code === "ENOTDIR") {
      console.error(
        `❌ Error: Path is not a directory: ${sourcePath || targetPath}`
      );
    } else {
      console.error(`❌ Unexpected error: ${err.message}`);
    }
    process.exit(1);
  }
}

// Handle duplicates command execution
async function handleDuplicates() {
  const targetDir = process.argv[3];

  // Validate input arguments
  if (!targetDir) {
    console.error("❌ Error: No directory path specified");
    console.log("Usage: node file-organizer.js duplicates /path/to/directory");
    process.exit(1);
  }

  const dirPath = path.resolve(targetDir);

  try {
    // Verify directory exists and is accessible before scanning
    const stats = await fs.stat(dirPath);
    if (!stats.isDirectory()) {
      console.error(`❌ Error: Path is not a directory: ${dirPath}`);
      process.exit(1);
    }

    const duplicateFinder = new DuplicateFinder();

    // Handle progress updates during hash calculation
    duplicateFinder.on("file-processed", (progress) => {
      process.stdout.write(
        `\rCalculating hashes... ${createProgressBar(
          progress.current,
          progress.total
        )}`
      );
    });

    // Handle successful duplicate finding completion
    duplicateFinder.on("duplicates-found", (results) => {
      process.stdout.write("\r");
      console.log("Calculating hashes... ✓ Complete\n");
      displayDuplicates(dirPath, results);
    });

    // Handle errors emitted by duplicateFinder
    duplicateFinder.on("error", (errorInfo) => {
      console.error(`\n❌ ${errorInfo.message}`);
    });

    // Start the duplicate finding process
    await duplicateFinder.findDuplicates(dirPath);
  } catch (err) {
    // Handle different types of file system errors with user-friendly messages
    if (err.code === "ENOENT") {
      console.error(`❌ Error: Directory not found: ${dirPath}`);
    } else if (err.code === "EACCES") {
      console.error(`❌ Error: Permission denied: ${dirPath}`);
    } else if (err.code === "ENOTDIR") {
      console.error(`❌ Error: Path is not a directory: ${dirPath}`);
    } else {
      console.error(`❌ Unexpected error: ${err.message}`);
    }
    process.exit(1);
  }
}

// Handle scan command
async function handleScan() {
  const targetDir = process.argv[3];

  // Validate input arguments
  if (!targetDir) {
    console.error("❌ Error: No directory path specified");
    console.log("Usage: node file-organizer.js scan /path/to/directory");
    process.exit(1);
  }

  const dirPath = path.resolve(targetDir);

  try {
    // Verify directory exists and is accessible before scanning
    const stats = await fs.stat(dirPath);
    if (!stats.isDirectory()) {
      console.error(`❌ Error: Path is not a directory: ${dirPath}`);
      process.exit(1);
    }

    const scanner = new Scanner();

    // Handle progress updates during scanning
    scanner.on("file-found", (progress) => {
      process.stdout.write(
        `\rProcessing... ${createProgressBar(progress.current, progress.total)}`
      );
    });

    // Handle successful scan completion
    scanner.on("scan-complete", (scanStats) => {
      process.stdout.write("\r");
      console.log("Processing... ✓ Complete\n");
      displayResults(dirPath, scanStats);
    });

    // Handle errors emitted by scanner
    scanner.on("error", (errorInfo) => {
      console.error(`\n❌ ${errorInfo.message}`);
    });

    // Start the directory scanning process
    await scanner.scan(dirPath);
  } catch (err) {
    // Handle different types of file system errors with user-friendly messages
    if (err.code === "ENOENT") {
      console.error(`❌ Error: Directory not found: ${dirPath}`);
    } else if (err.code === "EACCES") {
      console.error(`❌ Error: Permission denied: ${dirPath}`);
    } else if (err.code === "ENOTDIR") {
      console.error(`❌ Error: Path is not a directory: ${dirPath}`);
    } else {
      console.error(`❌ Unexpected error: ${err.message}`);
    }
    process.exit(1);
  }
}

// Display help information with available commands and examples
function displayHelp() {
  console.log("📋 File Organizer CLI");
  console.log("A tool to analyze, organize, and clean up your directories\n");
  console.log("Available commands:");
  console.log(
    "  scan <directory>                    - Analyze directory and show statistics"
  );
  console.log(
    "  duplicates <directory>              - Find and list duplicate files"
  );
  console.log(
    "  organize <source> <target>          - Organize files by category/type"
  );
  console.log(
    "  cleanup <directory> [options]       - Delete old and unused files\n"
  );
  console.log("Cleanup options:");
  console.log(
    "  --older-than <days>                 - Delete files older than N days (default: 90)"
  );
  console.log(
    "  --confirm                           - Actually delete files (dry run by default)\n"
  );
  console.log("Examples:");
  console.log("  node file-organizer.js scan ~/Downloads");
  console.log("  node file-organizer.js duplicates ~/Documents");
  console.log("  node file-organizer.js organize ~/Downloads ~/Organized");
  console.log("  node file-organizer.js cleanup ~/Downloads --older-than 90");
  console.log(
    "  node file-organizer.js cleanup ~/Downloads --older-than 90 --confirm"
  );
}

// Main entry point - parse command and execute corresponding handler
async function main() {
  const command = process.argv[2];

  try {
    switch (command) {
      case "scan":
        await handleScan();
        break;
      case "duplicates":
        await handleDuplicates();
        break;
      case "organize":
        await handleOrganize();
        break;
      case "cleanup":
        await handleCleanup();
        break;
      default:
        displayHelp();
        break;
    }
  } catch (err) {
    console.error(`❌ Fatal error: ${err.message}`);
    process.exit(1);
  }
}

// Execute main function and catch any unhandled errors
main().catch((err) => {
  console.error(`❌ Fatal error: ${err.message}`);
  process.exit(1);
});
